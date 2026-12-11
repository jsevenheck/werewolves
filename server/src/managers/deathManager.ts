import type { Namespace } from 'socket.io';
import { addLog, clearRoomTimers, getPlayerRoleLabel, localizedMessage } from '../utils/helpers';
import { HUNTER_SHOT_TIMEOUT_MS } from '../config/constants';
import type { ClientToServerEvents, ServerToClientEvents } from '../../../core/src/events';
import type { NightDeathAnnouncement, Room } from '../../../core/src/types';
import { startNextMayorSelection } from './mayorManager';
import { schedulePhaseTransition } from './phaseManager';

function queueDeath(room: Room, playerId: string, reason: string) {
  room.pendingDeaths.push({ playerId, reason });
}

function shiftNextValidHunter(room: Room) {
  while (room.hunterShotQueue.length) {
    const nextId = room.hunterShotQueue.shift();
    if (!nextId) continue;
    const hunter = room.players[nextId];
    if (hunter && hunter.role === 'hunter' && !hunter.alive) {
      return nextId;
    }
  }
  return null;
}

function startHunterShot(
  room: Room,
  hunterId: string,
  broadcastRoom: (room: Room) => void,
  io?: Namespace<ClientToServerEvents, ServerToClientEvents>,
  shouldBroadcast = true
) {
  room.awaitingHunterShot = hunterId;
  if (room.hunterShotTimer) {
    clearTimeout(room.hunterShotTimer);
    room.hunterShotTimer = null;
  }
  room.hunterShotEndsAt = Date.now() + HUNTER_SHOT_TIMEOUT_MS;

  const hunter = room.players[hunterId];
  addLog(
    room,
    'The village wakes up. The Hunter is choosing a target.',
    null,
    localizedMessage('server.logs.hunterAwakens')
  );
  const socket = io && hunter?.socketId && io.sockets?.get(hunter.socketId);
  if (socket && hunter?.connected) {
    socket.emit('hunterPrompt', { roomCode: room.code });
  }

  // Auto-skip hunter shot after timeout if no response
  room.hunterShotTimer = setTimeout(() => {
    if (room.awaitingHunterShot === hunterId) {
      addLog(
        room,
        `Hunter shot timed out. No target selected.`,
        null,
        localizedMessage('server.logs.hunterTimeout')
      );
      room.awaitingHunterShot = null;
      room.hunterShotTimer = null;
      room.hunterShotEndsAt = null;

      // Check for next hunter in queue
      if (!startNextHunterShot(room, broadcastRoom, io)) {
        // No more hunters, check for mayor selections before checking win conditions
        if (!startNextMayorSelection(room, broadcastRoom, io)) {
          // No more mayor selections, check win conditions
          checkWinners(room);
          if (!room.winner) {
            // No winner, resume game flow
            if (!room.awaitingHunterShot && !room.awaitingMayorSelection) {
              if (room.phase === 'day') {
                // Mark vote as resolved; host must manually proceed to night
                room.dayVoteResolved = true;
              } else if (room.phase === 'night' && room.phaseStep === 'resolve') {
                // Resume night->day transition after hunter shot during night
                schedulePhaseTransition(room, 'nightToDay', broadcastRoom);
              }
            }
          }
        }
      }
      broadcastRoom(room);
    }
  }, HUNTER_SHOT_TIMEOUT_MS);
  room.hunterShotTimer.unref?.();

  if (shouldBroadcast) {
    broadcastRoom(room);
  }
}

function startNextHunterShot(
  room: Room,
  broadcastRoom: (room: Room) => void,
  io?: Namespace<ClientToServerEvents, ServerToClientEvents>
) {
  if (room.awaitingHunterShot || !room.hunterShotQueue.length) {
    return false;
  }
  const nextId = shiftNextValidHunter(room);
  if (!nextId) {
    return false;
  }
  startHunterShot(room, nextId, broadcastRoom, io, true);
  return true;
}

function resolveDeaths(
  room: Room,
  context: 'general' | 'night' | 'day' = 'general',
  broadcastRoom: (room: Room) => void,
  io?: Namespace<ClientToServerEvents, ServerToClientEvents>,
  options: { finalHunterShotAtWerewolf?: boolean } = {}
) {
  const announced: NightDeathAnnouncement[] = [];
  while (room.pendingDeaths.length) {
    const next = room.pendingDeaths.shift();
    if (!next) break;
    const { playerId, reason } = next;
    const player = room.players[playerId];
    if (!player || !player.alive) continue;
    player.alive = false;
    if (room.voteState?.votes) {
      delete room.voteState.votes[playerId];
    }
    if (room.wolfVotes) {
      delete room.wolfVotes[playerId];
    }
    announced.push({ name: player.name, role: player.role });
    const roleLabel = getPlayerRoleLabel(player);
    addLog(
      room,
      `${player.name} died (${reason}). Role: ${roleLabel}.`,
      `${player.name} died. Role: ${roleLabel}.`,
      localizedMessage('server.logs.diedPrivate', {
        name: player.name,
        reason,
        role: player.role ?? 'villager',
      }),
      localizedMessage('server.logs.diedPublic', {
        name: player.name,
        role: player.role ?? 'villager',
      })
    );
    if (player.role === 'hunter' && !room.winner) {
      const alreadyQueued =
        room.awaitingHunterShot === player.id || room.hunterShotQueue.includes(player.id);
      if (!alreadyQueued) {
        room.hunterShotQueue.push(player.id);
      }
      if (!room.awaitingHunterShot) {
        const nextId = shiftNextValidHunter(room);
        if (nextId) {
          startHunterShot(room, nextId, broadcastRoom, io, false);
        }
      }
    }
    // Handle mayor succession when mayor dies
    if (room.mayorId === playerId && !room.winner) {
      const alreadyQueued =
        room.awaitingMayorSelection === player.id || room.mayorSelectionQueue.includes(player.id);
      if (!alreadyQueued) {
        room.mayorSelectionQueue.push(player.id);
      }
    }
    if (room.lovers && (room.lovers.aId === playerId || room.lovers.bId === playerId)) {
      const otherId = room.lovers.aId === playerId ? room.lovers.bId : room.lovers.aId;
      const other = room.players[otherId];
      if (other && other.alive) {
        queueDeath(room, otherId, 'died of heartbreak');
      }
    }
  }
  if (announced.length && context === 'night') {
    room.lastNightDeaths = (room.lastNightDeaths || []).concat(announced);
  }
  if (context === 'day') {
    if (announced.length) {
      room.lastDayDeaths = (room.lastDayDeaths || []).concat(announced);
      // If there were any day deaths, clear lastDayMessage since the death announcement itself is sufficient.
      room.lastDayMessage = null;
      room.lastDayMessageI18n = null;
    }
  }
  if (!room.awaitingHunterShot && room.hunterShotQueue.length === 0) {
    const hasMoreMayorSelections = startNextMayorSelection(room, broadcastRoom, io);
    // Check winners if no new mayor selections were started
    // If a mayor selection is already in progress, we'll check winners after it completes
    if (!hasMoreMayorSelections) {
      checkWinners(room, options);
      // If in day phase and no more actions pending, mark vote as resolved so host can proceed
      if (room.phase === 'day' && context === 'day' && !room.winner) {
        room.dayVoteResolved = true;
      }
    }
  }
  broadcastRoom(room);
}

function checkWinners(room: Room, options: { finalHunterShotAtWerewolf?: boolean } = {}) {
  if (room.winner) return;
  const alive = Object.values(room.players).filter((p) => p.alive);
  const wolves = alive.filter((p) => p.role === 'werewolf');
  if (!alive.length) {
    // A Hunter shot that kills the last Werewolf makes the Werewolf team
    // win the simultaneous final death. The flag survives a deferred
    // winner check (e.g. mayor succession) and is consumed here.
    const finalHunterShotAtWerewolf =
      room.finalHunterShotAtWerewolf === true || options.finalHunterShotAtWerewolf === true;
    room.finalHunterShotAtWerewolf = false;
    const team = finalHunterShotAtWerewolf ? 'wolves' : 'village';
    const reason = finalHunterShotAtWerewolf
      ? 'No players remain; Werewolves win.'
      : 'All Werewolves are dead.';
    room.winner = { team, reason };
    room.phase = 'ended';
    room.phaseStep = null;
    room.nextNightStep = null;
    room.phaseTransition = null;
    room.awaitingMayorSelection = null;
    room.mayorSelectionQueue = [];
    clearRoomTimers(room);
    return;
  }
  const hasPendingResolution = Boolean(
    room.pendingDeaths?.length ||
    room.awaitingHunterShot ||
    room.hunterShotQueue?.length ||
    room.awaitingMayorSelection ||
    room.mayorSelectionQueue?.length
  );
  if (!hasPendingResolution) {
    room.finalHunterShotAtWerewolf = false;
  }
  if (!wolves.length) {
    room.finalHunterShotAtWerewolf = false;
    room.winner = { team: 'village', reason: 'All Werewolves are dead.' };
    room.phase = 'ended';
    room.phaseStep = null;
    room.nextNightStep = null;
    room.phaseTransition = null;
    room.awaitingMayorSelection = null;
    room.mayorSelectionQueue = [];
    clearRoomTimers(room);
    return;
  }
  const others = alive.length - wolves.length;

  // Wolves have strict majority - game over regardless of special abilities
  if (wolves.length > others) {
    room.finalHunterShotAtWerewolf = false;
    room.winner = { team: 'wolves', reason: 'Werewolves have the majority.' };
    room.phase = 'ended';
    room.phaseStep = null;
    room.nextNightStep = null;
    room.phaseTransition = null;
    room.awaitingMayorSelection = null;
    room.mayorSelectionQueue = [];
    clearRoomTimers(room);
    return;
  }

  // Wolves at parity - check if village has abilities that could turn the tide
  if (wolves.length === others) {
    // A one-versus-one end state is already decided: the Werewolf wins. Do
    // not keep the game alive because of Mayor or Hunter counterplay.
    if (wolves.length === 1 && others === 1) {
      room.finalHunterShotAtWerewolf = false;
      room.winner = { team: 'wolves', reason: 'Werewolves reached parity.' };
      room.phase = 'ended';
      room.phaseStep = null;
      room.nextNightStep = null;
      room.phaseTransition = null;
      room.awaitingMayorSelection = null;
      room.mayorSelectionQueue = [];
      clearRoomTimers(room);
      return;
    }
    // A Witch with both potions can still break parity (heal + poison), but
    // with Werewolves alive that is counterplay, not a village win.
    const witchWithBothPotions =
      alive.some((p) => p.role === 'witch') &&
      room.witchState.poisonAvailable &&
      room.witchState.healAvailable;
    const hunterAlive = alive.some((p) => p.role === 'hunter');
    const hasPendingMayorSelection =
      room.awaitingMayorSelection || room.mayorSelectionQueue.length > 0;

    // At parity, mayor's tie-breaking power in voting is crucial
    const mayor = room.mayorId ? room.players[room.mayorId] : null;
    const villageMayorAlive = mayor?.alive === true && mayor.team === 'village';

    // Only a village-aligned Mayor can provide counterplay for the village.
    if (witchWithBothPotions || hunterAlive || hasPendingMayorSelection || villageMayorAlive) {
      return;
    }

    room.finalHunterShotAtWerewolf = false;
    room.winner = { team: 'wolves', reason: 'Werewolves reached parity.' };
    room.phase = 'ended';
    room.phaseStep = null;
    room.nextNightStep = null;
    room.phaseTransition = null;
    room.awaitingMayorSelection = null;
    room.mayorSelectionQueue = [];
    clearRoomTimers(room);
  }
}

// Resume the paused phase once every Hunter shot / Mayor succession is done.
// Day: the host proceeds to night manually. Night: continue to day.
function resumeAfterPendingActions(room: Room, broadcastRoom: (room: Room) => void) {
  if (room.winner || room.awaitingHunterShot || room.awaitingMayorSelection) return;
  if (room.phase === 'day') {
    room.dayVoteResolved = true;
  } else if (room.phase === 'night' && room.phaseStep === 'resolve') {
    schedulePhaseTransition(room, 'nightToDay', broadcastRoom);
  }
}

export { queueDeath, resolveDeaths, startNextHunterShot, checkWinners, resumeAfterPendingActions };
