import type { Namespace } from 'socket.io';
import {
  NIGHT_DELAY_MS,
  NIGHT_TO_DAY_DELAY_MS,
  DAY_TO_NIGHT_DELAY_MS,
  POST_ARMOR_DELAY_MS,
  LOVERS_REVEAL_TIMEOUT_MS,
  ROLE_REVEAL_TIMEOUT_MS,
  POST_MAYOR_DELAY_MS,
  POST_REVEAL_DELAY_MS,
} from '../config/constants';
import {
  createVoteState,
  addLog,
  clearRoomTimers,
  getJesusReturningNextMorning,
  localizedMessage,
} from '../utils/helpers';
import type { ClientToServerEvents, ServerToClientEvents } from '../../../core/src/events';
import type { NightStep, PhaseTransition, Room } from '../../../core/src/types';
import { resolveNight, advanceNightStep } from './nightManager';
import { checkWinners } from './deathManager';

function startNight(room: Room) {
  room.phase = 'night';
  room.phaseStep = 'wolves';
  room.nextNightStep = null;
  room.phaseTransition = null;
  clearRoomTimers(room);
  room.hunterShotQueue = [];
  room.mayorSelectionQueue = [];
  room.wolfVotes = {};
  // Don't pre-initialize wolf votes - leave them undefined until wolves actually vote
  room.wolfTarget = null;
  room.seerActed = false;
  room.seerAwaitingDismiss = false;
  room.lastGuardedTarget = room.guardedTarget;
  room.guardedTarget = null;
  room.guardActed = false;
  // Staying at home does not lock anyone for the next night.
  const harlotId = Object.values(room.players).find((p) => p.role === 'harlot')?.id;
  room.lastHarlotVisitedTarget =
    room.harlotVisitedTarget !== harlotId ? room.harlotVisitedTarget : null;
  room.harlotVisitedTarget = null;
  room.harlotActed = false;
  room.pendingDeaths = [];
  room.lastNightDeaths = [];
  room.lastDayDeaths = [];
  room.lastDayMessage = null;
  room.lastDayMessageI18n = null;
  room.voteState = createVoteState();
  room.awaitingHunterShot = null;
  room.awaitingMayorSelection = null;
  room.dayVoteResolved = false;
  room.discussionEndsAt = null;
  room.loversAcknowledged = [];
  room.loversRevealEndsAt = null;
}

/** Starts the first night, unless the starting line-up has already decided the game. */
function startFirstNight(room: Room): boolean {
  startNight(room);
  checkWinners(room);
  return !room.winner;
}

function scheduleNightStep(
  room: Room,
  nextStep: NightStep,
  broadcastRoom: (room: Room) => void,
  io: Namespace<ClientToServerEvents, ServerToClientEvents>
) {
  clearRoomTimers(room);
  room.phaseStep = 'transition';
  room.nextNightStep = resolveNightStep(room, nextStep);
  room.phaseTransition = null;
  broadcastRoom(room);
  room.transitionTimer = setTimeout(() => {
    room.transitionTimer = null;
    if (room.phase !== 'night') return;
    // A role can leave during the pause. Skip it without charging a second pause.
    const resolvedStep = resolveNightStep(room, nextStep);
    room.phaseStep = resolvedStep;
    room.nextNightStep = null;
    if (resolvedStep === 'resolve') {
      resolveNight(room, broadcastRoom, io);
    } else if (
      resolvedStep === 'seer' ||
      resolvedStep === 'witch' ||
      resolvedStep === 'guard' ||
      resolvedStep === 'harlot'
    ) {
      advanceNightStep(room, broadcastRoom, io);
    } else {
      broadcastRoom(room);
    }
  }, NIGHT_DELAY_MS);
}

function beginDay(room: Room) {
  const jesus = getJesusReturningNextMorning(room);
  room.dayCount += 1;
  room.phase = 'day';
  room.phaseStep = null;
  room.nextNightStep = null;
  room.voteState = createVoteState();
  room.dayVoteResolved = false;
  // Start the configured discussion period before voting opens.
  room.discussionEndsAt =
    room.discussionTimerSeconds > 0 ? Date.now() + room.discussionTimerSeconds * 1000 : null;
  addLog(
    room,
    `Day ${room.dayCount} has begun.`,
    null,
    localizedMessage('server.logs.dayBegun', { count: room.dayCount })
  );
  if (jesus) {
    jesus.alive = true;
    // His Lover died with him and stays dead: the couple is over.
    if (room.lovers?.aId === jesus.id || room.lovers?.bId === jesus.id) room.lovers = null;
    addLog(
      room,
      `${jesus.name} (Jesus) has returned from the dead.`,
      null,
      localizedMessage('server.logs.jesusReturned', { name: jesus.name })
    );
  }
}

function schedulePhaseTransition(
  room: Room,
  kind: PhaseTransition,
  broadcastRoom: (room: Room) => void
) {
  clearRoomTimers(room);
  room.phaseTransition = kind;
  room.nextNightStep = null;
  room.roleRevealEndsAt = null;
  if (kind === 'postArmor') {
    room.loversAcknowledged = [];
    room.loversRevealEndsAt = room.lovers ? Date.now() + LOVERS_REVEAL_TIMEOUT_MS : null;
  }
  if (room.phase === 'night') {
    room.phaseStep = 'transition';
  }
  broadcastRoom(room);
  // With Lovers chosen, postArmor waits for every player to confirm the
  // Lovers popup (see tryFinishLoversReveal), at most LOVERS_REVEAL_TIMEOUT_MS.
  const waitForLovers = kind === 'postArmor' && !!room.lovers;
  const delayMs =
    kind === 'postReveal'
      ? POST_REVEAL_DELAY_MS
      : kind === 'postMayor'
        ? POST_MAYOR_DELAY_MS
        : kind === 'postArmor'
          ? waitForLovers
            ? LOVERS_REVEAL_TIMEOUT_MS
            : POST_ARMOR_DELAY_MS
          : kind === 'nightToDay'
            ? NIGHT_TO_DAY_DELAY_MS
            : kind === 'dayToNight'
              ? DAY_TO_NIGHT_DELAY_MS
              : NIGHT_TO_DAY_DELAY_MS;
  room.phaseTimer = setTimeout(() => {
    room.phaseTimer = null;
    if (room.winner) return;
    room.phaseTransition = null;
    if (kind === 'postReveal') {
      advanceFromReveal(room, broadcastRoom);
      return;
    }
    if (kind === 'postMayor') {
      advanceFromMayor(room, broadcastRoom);
      return;
    }
    if (kind === 'postArmor') {
      beginFirstNight(room, broadcastRoom);
      return;
    }
    if (kind === 'nightToDay') {
      beginDay(room);
      broadcastRoom(room);
      return;
    }
    if (kind === 'dayToNight') {
      startNight(room);
      room.phaseStep = 'transition';
      room.nextNightStep = 'wolves';
      broadcastRoom(room);
      room.transitionTimer = setTimeout(() => {
        room.transitionTimer = null;
        if (room.phase !== 'night' || room.phaseStep !== 'transition') return;
        room.phaseStep = 'wolves';
        room.nextNightStep = null;
        broadcastRoom(room);
      }, NIGHT_DELAY_MS);
      return;
    }
  }, delayMs);
}

function beginFirstNight(room: Room, broadcastRoom: (room: Room) => void) {
  if (!startFirstNight(room)) {
    broadcastRoom(room);
    return;
  }
  room.phaseStep = 'transition';
  room.nextNightStep = 'wolves';
  broadcastRoom(room);
  room.transitionTimer = setTimeout(() => {
    room.transitionTimer = null;
    if (room.phase !== 'night' || room.phaseStep !== 'transition') return;
    room.phaseStep = 'wolves';
    room.nextNightStep = null;
    broadcastRoom(room);
  }, NIGHT_DELAY_MS);
}

// Connected players gate the Lovers popup; a disconnected one never blocks it.
function loversRevealProgress(room: Room) {
  const connected = Object.values(room.players).filter((p) => p.connected);
  const acknowledged = connected.filter((p) => room.loversAcknowledged.includes(p.id)).length;
  return { acknowledged, required: connected.length };
}

/** Starts the first night early once every connected player confirmed the Lovers popup. */
function tryFinishLoversReveal(room: Room, broadcastRoom: (room: Room) => void): boolean {
  // loversRevealEndsAt is set from Amor's choice until the first night starts (also
  // after a Lover left: the minimum pause below is measured from it).
  if (room.phaseTransition !== 'postArmor' || !room.loversRevealEndsAt) return false;
  // A Lover left and the couple dissolved: nothing is left to confirm.
  if (room.lovers) {
    const { acknowledged, required } = loversRevealProgress(room);
    if (acknowledged < required) return false;
  }
  // Everyone is done, but the narrator's Lovers instruction (~9s) must not be cut
  // off: wake the Werewolves no earlier than the pause used without Lovers. The
  // 30s deadline (phaseTimer) stays; the pause re-checks the quorum when it ends,
  // because a player may come back unconfirmed in the meantime.
  const startedAt = room.loversRevealEndsAt - LOVERS_REVEAL_TIMEOUT_MS;
  const waitMs = startedAt + POST_ARMOR_DELAY_MS - Date.now();
  if (waitMs > 0) {
    if (!room.transitionTimer) {
      room.transitionTimer = setTimeout(() => {
        room.transitionTimer = null;
        tryFinishLoversReveal(room, broadcastRoom);
      }, waitMs);
      room.transitionTimer.unref?.();
    }
    return false;
  }
  clearRoomTimers(room);
  room.phaseTransition = null;
  beginFirstNight(room, broadcastRoom);
  return true;
}

/** Role popup at game start: continue after every connected player confirmed, at most 30s. */
function startRoleRevealTimer(room: Room, broadcastRoom: (room: Room) => void) {
  clearRoomTimers(room);
  room.roleRevealEndsAt = Date.now() + ROLE_REVEAL_TIMEOUT_MS;
  room.phaseTimer = setTimeout(() => {
    room.phaseTimer = null;
    if (room.phase !== 'roleReveal' || room.phaseTransition) return;
    schedulePhaseTransition(room, 'postReveal', broadcastRoom);
  }, ROLE_REVEAL_TIMEOUT_MS);
  room.phaseTimer.unref?.();
}

function tryFinishRoleReveal(room: Room, broadcastRoom: (room: Room) => void): boolean {
  if (room.phase !== 'roleReveal' || room.phaseTransition) return false;
  const connected = Object.values(room.players).filter((p) => p.connected);
  if (!connected.length || connected.some((p) => !p.ready)) return false;
  schedulePhaseTransition(room, 'postReveal', broadcastRoom);
  return true;
}

function holdDayToNightTransition(room: Room, broadcastRoom: (room: Room) => void) {
  schedulePhaseTransition(room, 'dayToNight', broadcastRoom);
}

function resolveNightStep(room: Room, nextStep: NightStep): NightStep {
  if (nextStep === 'seer') {
    const seerAlive = Object.values(room.players).some((p) => p.role === 'seer' && p.alive);
    if (!seerAlive) {
      return resolveNightStep(room, 'witch');
    }
  }
  if (nextStep === 'witch') {
    const witchAlive = Object.values(room.players).some((p) => p.role === 'witch' && p.alive);
    if (!witchAlive) {
      return resolveNightStep(room, 'guard');
    }
  }
  if (nextStep === 'guard') {
    const guardAlive = Object.values(room.players).some((p) => p.role === 'guard' && p.alive);
    if (!guardAlive) {
      return resolveNightStep(room, 'harlot');
    }
  }
  if (nextStep === 'harlot') {
    const harlotAlive = Object.values(room.players).some((p) => p.role === 'harlot' && p.alive);
    if (!harlotAlive) {
      return 'resolve';
    }
  }
  return nextStep;
}

function advanceFromReveal(room: Room, broadcastRoom: (room: Room) => void) {
  const mayorEnabled = room.passiveRoleConfig?.mayor !== false;
  room.phaseStep = null;
  room.mayorId = null;
  room.voteState = createVoteState();
  if (mayorEnabled) {
    room.phase = 'mayor';
    addLog(
      room,
      'Mayor election begins.',
      null,
      localizedMessage('server.logs.mayorElectionBegins')
    );
    broadcastRoom(room);
    return;
  }
  addLog(
    room,
    'Mayor role disabled. Skipping election.',
    null,
    localizedMessage('server.logs.mayorDisabled')
  );
  if (
    room.roleConfig.armor > 0 &&
    Object.values(room.players).some((p) => p.role === 'armor' && p.alive)
  ) {
    room.phase = 'armor';
  } else {
    startFirstNight(room);
  }
  broadcastRoom(room);
}

function advanceFromMayor(room: Room, broadcastRoom: (room: Room) => void) {
  if (
    room.roleConfig.armor > 0 &&
    Object.values(room.players).some((p) => p.role === 'armor' && p.alive)
  ) {
    room.phase = 'armor';
    room.phaseStep = null;
  } else {
    startFirstNight(room);
  }
  broadcastRoom(room);
}

function notifyLovers(room: Room) {
  if (!room.lovers) return;
  const loverA = room.players[room.lovers.aId];
  const loverB = room.players[room.lovers.bId];
  if (loverA && loverB) {
    addLog(
      room,
      `${loverA.name} and ${loverB.name} are now Lovers.`,
      'Two players are now Lovers.',
      localizedMessage('server.logs.loversPrivate', { loverA: loverA.name, loverB: loverB.name }),
      localizedMessage('server.logs.loversPublic')
    );
  }
}

export {
  startNight,
  startFirstNight,
  scheduleNightStep,
  schedulePhaseTransition,
  holdDayToNightTransition,
  advanceFromReveal,
  advanceFromMayor,
  notifyLovers,
  beginDay,
  beginFirstNight,
  loversRevealProgress,
  tryFinishLoversReveal,
  startRoleRevealTimer,
  tryFinishRoleReveal,
};
