import type { Namespace } from 'socket.io';
import { NIGHT_RESOLVE_DELAY_MS, SEER_RESULT_TIMEOUT_MS } from '../config/constants';
import { scheduleNightStep, schedulePhaseTransition } from './phaseManager';
import { addLog, localizedMessage } from '../utils/helpers';
import type { ClientToServerEvents, ServerToClientEvents } from '../../../core/src/events';
import type { Room } from '../../../core/src/types';
import { queueDeath, resolveDeaths } from './deathManager';

function tryFinalizeWolfVote(
  room: Room,
  broadcastRoom: (room: Room) => void,
  io: Namespace<ClientToServerEvents, ServerToClientEvents>
): boolean {
  const wolves = Object.values(room.players).filter((p) => p.role === 'werewolf' && p.alive);
  if (!wolves.length) {
    scheduleNightStep(room, 'seer', broadcastRoom, io);
    return true;
  }
  // A disconnected Werewolf does not block the others, as long as one voted;
  // with no vote at all (e.g. the only Werewolf is offline) the host decides.
  const pending = wolves.some((wolf) => wolf.connected && room.wolfVotes[wolf.id] === undefined);
  const anyVote = wolves.some((wolf) => room.wolfVotes[wolf.id] !== undefined);
  if (pending || !anyVote) return false;
  const tally: Record<string, number> = {};
  Object.values(room.wolfVotes).forEach((targetId) => {
    // Only living players can be attacked (a target may have left meanwhile).
    if (!targetId || !room.players[targetId]?.alive) return;
    tally[targetId] = (tally[targetId] || 0) + 1;
  });
  let chosen: string | null = null;
  let max = 0;
  let tied: string[] = [];
  Object.entries(tally).forEach(([targetId, count]) => {
    if (count > max) {
      max = count;
      chosen = targetId;
      tied = [targetId];
    } else if (count === max) {
      tied.push(targetId);
    }
  });
  if (tied.length > 1) {
    chosen = tied[Math.floor(Math.random() * tied.length)] ?? null;
  }
  // Only after a host skip without any vote (all null) or when every target is gone.
  if (!chosen) {
    room.wolfTarget = null;
    addLog(
      room,
      'Werewolves chose no target.',
      null,
      localizedMessage('server.logs.wolfNoTarget'),
      null,
      true
    );
    scheduleNightStep(room, 'seer', broadcastRoom, io);
    return true;
  }
  room.wolfTarget = chosen;
  const wolfTargetName = chosen ? (room.players[chosen]?.name ?? null) : null;
  if (wolfTargetName) {
    addLog(
      room,
      `Werewolves chose to attack ${wolfTargetName}.`,
      null,
      localizedMessage('server.logs.wolfAttackTarget', { target: wolfTargetName }),
      null,
      true
    );
  }
  scheduleNightStep(room, 'seer', broadcastRoom, io);
  return true;
}

/** The Seer's result popup closes by itself after 30s, so the night never waits forever. */
function startSeerResultTimer(
  room: Room,
  broadcastRoom: (room: Room) => void,
  io: Namespace<ClientToServerEvents, ServerToClientEvents>
) {
  if (room.seerResultTimer) clearTimeout(room.seerResultTimer);
  room.seerResultEndsAt = Date.now() + SEER_RESULT_TIMEOUT_MS;
  room.seerResultTimer = setTimeout(() => {
    room.seerResultTimer = null;
    room.seerResultEndsAt = null;
    if (room.phase !== 'night' || room.phaseStep !== 'seer' || !room.seerAwaitingDismiss) return;
    room.seerAwaitingDismiss = false;
    advanceNightStep(room, broadcastRoom, io);
  }, SEER_RESULT_TIMEOUT_MS);
  room.seerResultTimer.unref?.();
}

function advanceNightStep(
  room: Room,
  broadcastRoom: (room: Room) => void,
  io: Namespace<ClientToServerEvents, ServerToClientEvents>
) {
  if (room.phaseStep === 'seer') {
    const seerAlive = Object.values(room.players).some((p) => p.role === 'seer' && p.alive);
    if (!seerAlive || (room.seerActed && !room.seerAwaitingDismiss)) {
      room.seerActed = false;
      scheduleNightStep(room, 'witch', broadcastRoom, io);
      return;
    }
    broadcastRoom(room);
    return;
  }
  if (room.phaseStep === 'witch') {
    const witchAlive = Object.values(room.players).some((p) => p.role === 'witch' && p.alive);
    if (!witchAlive) {
      scheduleNightStep(room, 'guard', broadcastRoom, io);
      return;
    }
    broadcastRoom(room);
    return;
  }
  if (room.phaseStep === 'guard') {
    const guardAlive = Object.values(room.players).some((p) => p.role === 'guard' && p.alive);
    if (!guardAlive || room.guardActed) {
      room.guardActed = false;
      scheduleNightStep(room, 'harlot', broadcastRoom, io);
      return;
    }
    broadcastRoom(room);
    return;
  }
  if (room.phaseStep === 'harlot') {
    const harlotAlive = Object.values(room.players).some((p) => p.role === 'harlot' && p.alive);
    if (!harlotAlive || room.harlotActed) {
      room.harlotActed = false;
      scheduleNightStep(room, 'resolve', broadcastRoom, io);
      return;
    }
    broadcastRoom(room);
    return;
  }
}

function handleWitchDecision(
  room: Room,
  playerId: string | null,
  action: 'heal' | 'poison' | 'skip',
  targetId: string | null,
  broadcastRoom: (room: Room) => void,
  io: Namespace<ClientToServerEvents, ServerToClientEvents>
): boolean {
  // Handle skip action - advance to guard step immediately
  if (action === 'skip') {
    scheduleNightStep(room, 'guard', broadcastRoom, io);
    return true;
  }

  // Apply heal action if valid
  if (action === 'heal') {
    if (!room.witchState.healAvailable) return false;
    if (!room.wolfTarget) return false;
    const target = room.players[room.wolfTarget];
    if (!target || !target.alive) return false;
    room.witchState.healAvailable = false;
    room.healedTarget = room.wolfTarget;
    addLog(
      room,
      `Witch healed ${target.name}.`,
      null,
      localizedMessage('server.logs.witchHealed', { target: target.name }),
      null,
      true
    );
  }

  // Apply poison action if valid
  if (action === 'poison') {
    if (!room.witchState.poisonAvailable) return false;
    // The witch may not poison herself.
    if (targetId === playerId) return false;
    const target = targetId ? room.players[targetId] : null;
    if (!target || !target.alive) return false;
    room.witchState.poisonAvailable = false;
    room.poisonTarget = targetId;
    addLog(
      room,
      `Witch poisoned ${target.name}.`,
      null,
      localizedMessage('server.logs.witchPoisoned', { target: target.name }),
      null,
      true
    );
  }

  // Check if witch can still perform actions after applying the current action
  const targetPlayer = room.wolfTarget ? room.players[room.wolfTarget] : null;
  const canHeal =
    room.witchState.healAvailable && !!room.wolfTarget && !!targetPlayer && targetPlayer.alive;

  const alivePlayers = Object.values(room.players).filter((p) => p.alive);
  const actingWitch = playerId ? room.players[playerId] : null;
  const canPoison =
    room.witchState.poisonAvailable &&
    // Only allow poison when a real witch is acting; host skips pass null.
    !!actingWitch &&
    actingWitch.role === 'witch' &&
    actingWitch.alive &&
    alivePlayers.some((p) => p.id !== playerId);

  // If no more actions available, advance to guard step
  if (!canHeal && !canPoison) {
    scheduleNightStep(room, 'guard', broadcastRoom, io);
    return true;
  }

  // Witch can still act, broadcast updated state
  broadcastRoom(room);
  return true;
}

function resolveNight(
  room: Room,
  broadcastRoom: (room: Room) => void,
  io: Namespace<ClientToServerEvents, ServerToClientEvents>
) {
  // A Harlot who visited someone else is not at home: the Werewolves miss her.
  const harlot = Object.values(room.players).find((p) => p.role === 'harlot' && p.alive);
  const harlotAway =
    !!harlot && !!room.harlotVisitedTarget && room.harlotVisitedTarget !== harlot.id;
  const wolfTargetAway = harlotAway && room.wolfTarget === harlot?.id;

  // Wolf kill - blocked by heal, guard, or an empty house
  const wolfKillSucceeds =
    !!room.wolfTarget &&
    room.healedTarget !== room.wolfTarget &&
    room.guardedTarget !== room.wolfTarget &&
    !wolfTargetAway;

  if (wolfKillSucceeds && room.wolfTarget) {
    queueDeath(room, room.wolfTarget, 'eaten by Werewolves');
  }

  // Harlot additional death: if wolves killed the player the harlot visited, harlot dies too
  if (wolfKillSucceeds && harlotAway && harlot && room.harlotVisitedTarget === room.wolfTarget) {
    queueDeath(room, harlot.id, 'caught visiting the victim');
  }

  // Poison - intentionally blocked by guard protection.
  // Design decision: the guard's protection is absolute for that night,
  // blocking both wolf kills AND witch poison.
  if (room.poisonTarget && room.guardedTarget !== room.poisonTarget) {
    queueDeath(room, room.poisonTarget, 'poisoned by Witch');
  }
  room.healedTarget = null;
  room.poisonTarget = null;
  resolveDeaths(room, 'night', broadcastRoom, io);
  if (!room.winner && !room.awaitingHunterShot && !room.awaitingMayorSelection) {
    if (NIGHT_RESOLVE_DELAY_MS <= 0) {
      schedulePhaseTransition(room, 'nightToDay', broadcastRoom);
      return;
    }
    if (room.phaseTimer) {
      clearTimeout(room.phaseTimer);
      room.phaseTimer = null;
    }
    room.phaseTimer = setTimeout(() => {
      room.phaseTimer = null;
      if (room.winner || room.awaitingHunterShot) return;
      if (room.phase !== 'night' || room.phaseStep !== 'resolve') return;
      schedulePhaseTransition(room, 'nightToDay', broadcastRoom);
    }, NIGHT_RESOLVE_DELAY_MS);
    room.phaseTimer.unref?.();
  }
}

export {
  tryFinalizeWolfVote,
  advanceNightStep,
  startSeerResultTimer,
  handleWitchDecision,
  resolveNight,
};
