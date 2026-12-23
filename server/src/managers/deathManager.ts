import type { Namespace } from 'socket.io';
import {
  addLog,
  clearRoomTimers,
  getJesusReturningNextMorning,
  getPlayerRoleLabel,
  localizedMessage,
} from '../utils/helpers';
import { HUNTER_SHOT_TIMEOUT_MS } from '../config/constants';
import { JESUS_RETURN_DAYS } from '../../../core/src/constants';
import type { ClientToServerEvents, ServerToClientEvents } from '../../../core/src/events';
import type { NightDeathAnnouncement, Room, Team } from '../../../core/src/types';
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
  io?: Namespace<ClientToServerEvents, ServerToClientEvents>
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
    // Only the first death counts: Jesus returns once.
    if (player.role === 'jesus' && !room.jesusReturnDay) {
      room.jesusReturnDay = room.dayCount + JESUS_RETURN_DAYS;
    }
    if (player.role === 'hunter' && !room.winner) {
      const alreadyQueued =
        room.awaitingHunterShot === player.id || room.hunterShotQueue.includes(player.id);
      if (!alreadyQueued) {
        room.hunterShotQueue.push(player.id);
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
  // Nobody is left to shoot or to appoint: end in a draw now instead of
  // waiting for a Hunter shot / Mayor succession without targets.
  if (!Object.values(room.players).some((p) => p.alive)) {
    checkWinners(room);
  }
  // Wake a Hunter only after the whole chain (incl. heartbreak) has resolved.
  if (!room.winner && !room.awaitingHunterShot) {
    const nextId = shiftNextValidHunter(room);
    if (nextId) startHunterShot(room, nextId, broadcastRoom, io, false);
  }
  if (!room.awaitingHunterShot && room.hunterShotQueue.length === 0) {
    const hasMoreMayorSelections = startNextMayorSelection(room, broadcastRoom, io);
    // Check winners if no new mayor selections were started
    // If a mayor selection is already in progress, we'll check winners after it completes
    if (!hasMoreMayorSelections) {
      checkWinners(room);
      // If in day phase and no more actions pending, mark vote as resolved so host can proceed
      if (room.phase === 'day' && context === 'day' && !room.winner) {
        room.dayVoteResolved = true;
      }
    }
  }
  broadcastRoom(room);
}

function endGame(room: Room, team: Team, reason: string, coWinner?: 'lovers') {
  room.winner = coWinner ? { team, coWinner, reason } : { team, reason };
  room.phase = 'ended';
  room.phaseStep = null;
  room.nextNightStep = null;
  room.phaseTransition = null;
  room.awaitingHunterShot = null;
  room.hunterShotQueue = [];
  room.hunterShotEndsAt = null;
  room.awaitingMayorSelection = null;
  room.mayorSelectionQueue = [];
  room.roleRevealEndsAt = null;
  room.loversRevealEndsAt = null;
  clearRoomTimers(room);
}

function checkWinners(room: Room) {
  if (room.winner) return;
  // During a night the Werewolves' attack is still to come until their step is over.
  const nightAttackPending =
    room.phase === 'night' && (room.phaseStep === 'wolves' || room.nextNightStep === 'wolves');
  const returningJesus = getJesusReturningNextMorning(room);
  // After the attack nothing but his return comes next, so Jesus counts as alive.
  const jesusCounts = room.phase === 'night' && !nightAttackPending;
  // Otherwise a night lies before his return: the game may still turn at parity
  // (the attack can be averted), but he does not count as a living player.
  const jesusCounterplay = !!returningJesus && !jesusCounts;
  const alive = Object.values(room.players).filter(
    (p) => p.alive || (jesusCounts && p.id === returningJesus?.id)
  );
  if (!alive.length) {
    endGame(room, 'draw', 'No players remain; the game is a draw.');
    return;
  }
  const wolves = alive.filter((p) => p.role === 'werewolf');

  // Lovers from different teams (e.g. Werewolf + Villager) play for themselves
  // and win when they are the last two standing.
  const loverA = room.lovers ? room.players[room.lovers.aId] : undefined;
  const loverB = room.lovers ? room.players[room.lovers.bId] : undefined;
  const mixedCouple =
    !!loverA && !!loverB && loverA.alive && loverB.alive && loverA.team !== loverB.team;
  // ...or as soon as they outnumber everyone else (2 against 1), even a free
  // Werewolf: like the pack, a majority decides the game.
  if (mixedCouple && alive.length <= 3) {
    endGame(
      room,
      'lovers',
      alive.length === 2
        ? 'The Lovers are the last ones standing.'
        : 'The Lovers outnumber everyone else.'
    );
    return;
  }

  if (!wolves.length) {
    // A mixed couple without a Werewolf (e.g. Joker + Villager) that survived
    // reached its goal too: the village and the Lovers win together.
    if (mixedCouple) {
      endGame(
        room,
        'village',
        'All Werewolves are dead and the Lovers survived together.',
        'lovers'
      );
      return;
    }
    endGame(room, 'village', 'All Werewolves are dead.');
    return;
  }

  // A Werewolf in a mixed couple no longer hunts for the pack, so it does not
  // count toward the Werewolves' majority or parity.
  const pack = mixedCouple
    ? wolves.filter((p) => p.id !== loverA?.id && p.id !== loverB?.id)
    : wolves;
  if (!pack.length) return;
  const others = alive.length - pack.length;

  if (pack.length > others) {
    endGame(room, 'wolves', 'Werewolves have the majority.');
    return;
  }
  if (pack.length < others) return;

  // Parity from here on.
  const witchAlive = alive.some((p) => p.role === 'witch');
  const witchWithBothPotions =
    witchAlive && room.witchState.healAvailable && room.witchState.poisonAvailable;
  const hasPendingMayorSelection =
    !!room.awaitingMayorSelection || room.mayorSelectionQueue.length > 0;

  if (pack.length === 1) {
    // One Werewolf versus one player is decided at once.
    const other = alive.find((p) => p.id !== pack[0]?.id);
    // A day vote comes next (checked during the night after the Werewolves'
    // attack, or by day before the vote resolved): the vote is 1-1 and the
    // Mayor breaks the tie. Before the attack the Werewolf kills first.
    // dayVoteResolved is only set once Hunter / Mayor prompts are done; a death
    // by day (always the vote or its chain) already means the vote is over.
    const dayVoteDone = room.dayVoteResolved || room.lastDayDeaths.length > 0;
    const dayVoteNext =
      (room.phase === 'night' && !nightAttackPending) || (room.phase === 'day' && !dayVoteDone);
    if (dayVoteNext && other && room.mayorId === other.id && other.role !== 'joker') {
      endGame(room, 'village', 'The Mayor decides the last vote against the Werewolf.');
      return;
    }
    // A dead Mayor's successor is still to come: appointed before the vote, the
    // other player wins it (not the Joker, who wants to be voted out, and not a
    // Jesus who is still dead and so cannot be appointed).
    if (dayVoteNext && other?.alive && other.role !== 'joker' && hasPendingMayorSelection) return;
    if (witchAlive) {
      // Next phase is a night: the Werewolf must attack the Witch, who heals
      // herself and poisons the Werewolf.
      if (witchWithBothPotions && room.phase !== 'night' && !dayVoteNext) {
        endGame(room, 'village', 'The Witch saves herself and poisons the last Werewolf.');
        return;
      }
      // Otherwise the poison can still change the outcome: play it out.
      if (room.witchState.poisonAvailable) return;
    }
    if (jesusCounterplay) return;
    // The Werewolf kills the Hunter, who shoots the Werewolf: nobody is left.
    if (other?.role === 'hunter') {
      endGame(room, 'draw', 'The Werewolf and the Hunter take each other down.');
      return;
    }
    endGame(room, 'wolves', 'Werewolves reached parity.');
    return;
  }

  const hunterAlive = alive.some((p) => p.role === 'hunter');
  const mayor = room.mayorId ? room.players[room.mayorId] : null;
  // A living Mayor breaks ties against the pack unless they belong to it, also
  // a Mayor in a mixed couple (incl. the Werewolf Lover). A Joker Mayor does
  // not: the Joker wants to be voted out.
  const counterMayorAlive =
    mayor?.alive === true && mayor.role !== 'joker' && !pack.some((p) => p.id === mayor.id);
  if (
    witchWithBothPotions ||
    hunterAlive ||
    hasPendingMayorSelection ||
    counterMayorAlive ||
    jesusCounterplay
  ) {
    return;
  }
  endGame(room, 'wolves', 'Werewolves reached parity.');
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
