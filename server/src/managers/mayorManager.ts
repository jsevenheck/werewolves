import type { Namespace } from 'socket.io';
import { addLog, createVoteState, localizedMessage } from '../utils/helpers';
import { MAYOR_SELECTION_TIMEOUT_MS } from '../config/constants';
import { schedulePhaseTransition } from './phaseManager';
import type { ClientToServerEvents, ServerToClientEvents } from '../../../core/src/events';
import type { Room } from '../../../core/src/types';
import { checkWinners } from './deathManager';

function shiftNextValidMayorSelector(room: Room) {
  while (room.mayorSelectionQueue.length) {
    const nextId = room.mayorSelectionQueue.shift();
    if (!nextId) continue;
    const dyingMayor = room.players[nextId];
    if (dyingMayor && !dyingMayor.alive) {
      return nextId;
    }
  }
  return null;
}

function startMayorSelection(
  room: Room,
  dyingMayorId: string,
  broadcastRoom: (room: Room) => void,
  io?: Namespace<ClientToServerEvents, ServerToClientEvents>,
  shouldBroadcast = true
) {
  room.awaitingMayorSelection = dyingMayorId;
  if (room.mayorSelectionTimer) {
    clearTimeout(room.mayorSelectionTimer);
    room.mayorSelectionTimer = null;
  }
  room.mayorSelectionEndsAt = Date.now() + MAYOR_SELECTION_TIMEOUT_MS;

  const dyingMayor = room.players[dyingMayorId];
  const socket = io && dyingMayor?.socketId && io.sockets?.get(dyingMayor.socketId);
  if (socket && dyingMayor?.connected) {
    socket.emit('mayorPrompt', { roomCode: room.code });
  }

  // Auto-select random alive player after timeout if no response
  room.mayorSelectionTimer = setTimeout(() => {
    if (room.awaitingMayorSelection === dyingMayorId) {
      const alivePlayers = Object.values(room.players).filter((p) => p.alive);
      if (alivePlayers.length > 0) {
        const randomSuccessor = alivePlayers[Math.floor(Math.random() * alivePlayers.length)];
        if (!randomSuccessor) return;
        room.mayorId = randomSuccessor.id;
        addLog(
          room,
          `Mayor succession timed out. ${randomSuccessor.name} was randomly selected as the new Mayor.`,
          `Mayor succession timed out. ${randomSuccessor.name} was randomly selected as the new Mayor.`,
          localizedMessage('server.logs.mayorSuccessionRandom', { name: randomSuccessor.name }),
          localizedMessage('server.logs.mayorSuccessionRandom', { name: randomSuccessor.name })
        );
      } else {
        addLog(
          room,
          `Mayor succession timed out. No alive players to select.`,
          null,
          localizedMessage('server.logs.mayorSuccessionNoAlive')
        );
        room.mayorId = null;
      }

      room.awaitingMayorSelection = null;
      room.mayorSelectionTimer = null;
      room.mayorSelectionEndsAt = null;

      // Check for next mayor selection in queue
      if (!startNextMayorSelection(room, broadcastRoom, io)) {
        // No more mayor selections, resume game flow
        checkWinners(room);
        if (!room.winner && !room.awaitingHunterShot && !room.awaitingMayorSelection) {
          if (room.phase === 'day') {
            // Mark vote as resolved; host must manually proceed to night
            room.dayVoteResolved = true;
          } else if (room.phase === 'night' && room.phaseStep === 'resolve') {
            // Resume night->day transition after mayor succession during night
            schedulePhaseTransition(room, 'nightToDay', broadcastRoom);
          }
        }
      }
      broadcastRoom(room);
    }
  }, MAYOR_SELECTION_TIMEOUT_MS);
  room.mayorSelectionTimer.unref?.();

  if (shouldBroadcast) {
    broadcastRoom(room);
  }
}

function startNextMayorSelection(
  room: Room,
  broadcastRoom: (room: Room) => void,
  io?: Namespace<ClientToServerEvents, ServerToClientEvents>
) {
  // Hunter shots come first: their completion starts the succession.
  if (
    room.awaitingHunterShot ||
    room.awaitingMayorSelection ||
    !room.mayorSelectionQueue ||
    !room.mayorSelectionQueue.length
  ) {
    return false;
  }
  // Decide the game first when the new Mayor cannot change the outcome (e.g. all
  // Werewolves are dead). checkWinners treats a pending succession as village
  // counterplay, so a parity the Mayor could still break keeps the game going.
  checkWinners(room);
  if (room.winner) return false;
  const nextId = shiftNextValidMayorSelector(room);
  if (!nextId) {
    return false;
  }
  startMayorSelection(room, nextId, broadcastRoom, io, true);
  return true;
}

function finalizeMayorVote(room: Room, mayorId: string, broadcastRoom: (room: Room) => void) {
  const mayor = room.players[mayorId];
  if (!mayor || !mayor.alive) {
    return false;
  }
  room.mayorId = mayorId;
  room.voteState = createVoteState();
  addLog(
    room,
    `${mayor.name} has been elected as the Mayor.`,
    `${mayor.name} has been elected as the Mayor.`,
    localizedMessage('server.logs.mayorElected', { name: mayor.name }),
    localizedMessage('server.logs.mayorElected', { name: mayor.name })
  );
  schedulePhaseTransition(room, 'postMayor', broadcastRoom);
  return true;
}

function tryResolveMayorVote(
  room: Room,
  broadcastRoom: (room: Room) => void,
  options: { allowEarly?: boolean } = {}
) {
  if (room.phase !== 'mayor') return false;
  if (room.mayorId) return false;
  const allowEarly = !!options.allowEarly;
  const alivePlayers = Object.values(room.players).filter((p) => p.alive);
  const connectedAlive = alivePlayers.filter((p) => p.connected);
  const disconnectedAlive = alivePlayers.filter((p) => !p.connected);

  if (!allowEarly) {
    const everyoneConnectedVoted = connectedAlive.every(
      (p) => room.voteState.votes[p.id] !== undefined
    );
    if (connectedAlive.length > 0 && everyoneConnectedVoted && disconnectedAlive.length) {
      disconnectedAlive.forEach((player) => {
        if (room.voteState.votes[player.id] === undefined) {
          room.voteState.votes[player.id] = null;
        }
      });
    }
    const everyoneVoted = alivePlayers.every((p) => room.voteState.votes[p.id] !== undefined);
    if (!everyoneVoted) return false;
  } else {
    // Same rule as the day vote: the host may only end the election early while more
    // than half of the living players have not voted (they could still change the result).
    const missingVotes = alivePlayers.filter(
      (p) => room.voteState.votes[p.id] === undefined
    ).length;
    if (missingVotes > 0 && missingVotes <= alivePlayers.length / 2) return false;
  }

  const votes = Object.values(room.voteState.votes);
  const effectiveVotes = allowEarly ? votes.filter((value) => value !== undefined) : votes;
  const tallies: Record<string, number> = {};
  effectiveVotes.forEach((targetId) => {
    if (!targetId) return;
    tallies[targetId] = (tallies[targetId] || 0) + 1;
  });

  const entries = Object.entries(tallies);
  if (!effectiveVotes.length || !entries.length) {
    return false;
  }

  entries.sort((a, b) => b[1] - a[1]);
  const topEntry = entries[0];
  if (!topEntry) return false;
  const topCount = topEntry[1];
  const tied = entries.filter(([, count]) => count === topCount).map(([id]) => id);
  if (tied.length > 1) {
    if (!room.voteState.revoteFromTie) {
      room.voteState.revoteFromTie = tied;
      room.voteState.votes = {};
      addLog(
        room,
        'Mayor vote tied. Revote among highlighted players.',
        null,
        localizedMessage('server.logs.mayorVoteTied')
      );
      broadcastRoom(room);
      return false;
    }
    // Second tie after a revote resolves by random pick among tied candidates.
    const randomPick = tied[Math.floor(Math.random() * tied.length)];
    if (!randomPick) return false;
    return finalizeMayorVote(room, randomPick, broadcastRoom);
  }

  return finalizeMayorVote(room, topEntry[0], broadcastRoom);
}

export { startMayorSelection, startNextMayorSelection, tryResolveMayorVote };
