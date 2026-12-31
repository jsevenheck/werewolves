import type { Namespace, Socket } from 'socket.io';
import {
  sanitizeName,
  createVoteState,
  addLog,
  clearRoomTimers,
  errorResponse,
  localizedMessage,
  isDiscussionLocked,
} from '../utils/helpers';
import { createRoom, getRoom, deleteRoom } from '../models/room';
import { createPlayer, setSocketIndex, getSocketIndex, deleteSocketIndex } from '../models/player';
import {
  broadcastRoom,
  sendStateToPlayer,
  notifyAdminObserversRoomClosed,
} from '../managers/broadcastManager';
import {
  normalizeRoleConfig,
  normalizePassiveRoleConfig,
  validateCounts,
  assignRoles,
} from '../managers/roleManager';
import {
  schedulePhaseTransition,
  scheduleNightStep,
  advanceFromReveal,
  advanceFromMayor,
  startNight,
  startFirstNight,
  notifyLovers,
  holdDayToNightTransition,
  beginDay,
  tryFinishLoversReveal,
  startRoleRevealTimer,
  tryFinishRoleReveal,
} from '../managers/phaseManager';
import {
  tryFinalizeWolfVote,
  advanceNightStep,
  startSeerResultTimer,
  handleWitchDecision,
  resolveNight,
} from '../managers/nightManager';
import { tryResolveDayVote } from '../managers/voteManager';
import {
  queueDeath,
  resolveDeaths,
  startNextHunterShot,
  checkWinners,
  resumeAfterPendingActions,
} from '../managers/deathManager';
import { startNextMayorSelection, tryResolveMayorVote } from '../managers/mayorManager';
import type { ClientToServerEvents, ServerToClientEvents } from '../../../core/src/events';
import type { Player, Room } from '../../../core/src/types';

/**
 * Grace period before a disconnected player is marked offline.
 * Phones lock their screen and the OS immediately closes the WebSocket,
 * but the client reconnects within seconds. With this buffer the "Disconnected"
 * badge never flashes for brief interruptions.
 */
const RECONNECT_GRACE_MS = 5_000;
const pendingDisconnects = new Map<string, ReturnType<typeof setTimeout>>();

function cancelPendingDisconnect(playerId: string) {
  const timer = pendingDisconnects.get(playerId);
  if (timer) {
    clearTimeout(timer);
    pendingDisconnects.delete(playerId);
  }
}

// Exported so the admin close-session handler can cancel grace timers for
// every player in a room it is about to tear down.
export { cancelPendingDisconnect, removePlayerFromGame };

function getPlayerForSocket(room: Room, playerId: string, socketId: string) {
  const player = room.players[playerId];
  if (!player || player.socketId !== socketId) return null;
  return player;
}

function ensureActingHost(room: Room) {
  const owner = Object.values(room.players).find((player) => player.isHost);
  if (owner?.connected && room.hostId !== owner.id) {
    room.hostId = owner.id;
    return true;
  }
  const currentHost = room.hostId ? room.players[room.hostId] : null;
  if (currentHost?.connected) return false;
  const fallback = Object.values(room.players).find((player) => player.connected);
  if (fallback && room.hostId !== fallback.id) {
    room.hostId = fallback.id;
    return true;
  }
  return false;
}

function updateHostIfNeeded(room: Room) {
  ensureActingHost(room);
}

function detachSocketFromRoom(
  io: Namespace<ClientToServerEvents, ServerToClientEvents>,
  socketId: string,
  reason?: string
) {
  const ref = getSocketIndex(socketId);
  if (!ref) return;
  deleteSocketIndex(socketId);
  const room = getRoom(ref.roomCode);
  if (!room) return;
  const player = room.players[ref.playerId];
  if (!player) return;
  if (player.socketId !== socketId) return;
  player.connected = false;
  player.socketId = null;
  if (reason) {
    addLog(
      room,
      `${player.name} ${reason}.`,
      null,
      reason === 'left the room'
        ? localizedMessage('server.logs.leftRoom', { name: player.name })
        : localizedMessage('server.logs.playerReason', { name: player.name, reason })
    );
  }
  continueAfterDisconnect(io, room, player);
}

// A player lost their connection (disconnect after the grace period, or the
// same socket joined another room): nothing they still owe may block the game.
function continueAfterDisconnect(
  io: Namespace<ClientToServerEvents, ServerToClientEvents>,
  room: Room,
  player: Player
) {
  updateHostIfNeeded(room);
  if (room.phase === 'day' && player.alive && !room.phaseTransition && !room.awaitingHunterShot) {
    tryResolveDayVote(room, (r) => broadcastRoom(r, io), io);
  }
  if (room.phase === 'mayor' && player.alive) {
    tryResolveMayorVote(room, (r) => broadcastRoom(r, io));
  }
  if (
    room.phase === 'night' &&
    room.phaseStep === 'seer' &&
    room.seerAwaitingDismiss &&
    player.role === 'seer'
  ) {
    room.seerAwaitingDismiss = false;
    advanceNightStep(room, (r) => broadcastRoom(r, io), io);
    return;
  }
  // Several Werewolves: the votes of the others count without the missing one.
  if (
    room.phase === 'night' &&
    room.phaseStep === 'wolves' &&
    player.role === 'werewolf' &&
    player.alive &&
    tryFinalizeWolfVote(room, (r) => broadcastRoom(r, io), io)
  ) {
    return;
  }
  if (tryFinishLoversReveal(room, (r) => broadcastRoom(r, io))) return;
  if (tryFinishRoleReveal(room, (r) => broadcastRoom(r, io))) return;
  broadcastRoom(room, io);
}

/**
 * Removes a player from a running game and continues the flow, as if they left:
 * clears every reference (Lovers, targets, votes, prompts), re-evaluates votes,
 * night steps and popup quorums, and checks the winner. Used by leaveRoom and the
 * admin / host mid-game kicks. Returns true if the room was emptied and deleted.
 */
function removePlayerFromGame(
  io: Namespace<ClientToServerEvents, ServerToClientEvents>,
  room: Room,
  playerId: string
): boolean {
  const player = room.players[playerId];
  if (!player) return false;
  const wasAlive = player.alive;
  const playerRole = player.role;
  const playerPhaseStep = room.phaseStep;
  const wasPromptOwner =
    room.awaitingHunterShot === playerId || room.awaitingMayorSelection === playerId;

  delete room.players[playerId];

  // Clean up any references to this player
  if (room.mayorId === playerId) room.mayorId = null;
  if (room.wolfTarget === playerId) room.wolfTarget = null;
  if (room.healedTarget === playerId) room.healedTarget = null;
  if (room.poisonTarget === playerId) room.poisonTarget = null;
  if (room.guardedTarget === playerId) room.guardedTarget = null;
  if (room.harlotVisitedTarget === playerId) room.harlotVisitedTarget = null;
  // A "not twice in a row" lock on someone who is gone would show as "Unknown".
  if (room.lastGuardedTarget === playerId) room.lastGuardedTarget = null;
  if (room.lastHarlotVisitedTarget === playerId) room.lastHarlotVisitedTarget = null;
  // A protection the Guard already chose stays in effect for this night (like
  // a fixed attack); only the "not twice in a row" memory goes with the Guard.
  if (playerRole === 'guard') {
    room.lastGuardedTarget = null;
  }
  if (room.lovers && (room.lovers.aId === playerId || room.lovers.bId === playerId)) {
    room.lovers = null;
  }
  room.hunterShotQueue = room.hunterShotQueue.filter((id) => id !== playerId);
  room.mayorSelectionQueue = room.mayorSelectionQueue.filter((id) => id !== playerId);
  delete room.wolfVotes[playerId];
  // A Werewolf who chose the removed player has to choose again.
  for (const [wolfId, targetId] of Object.entries(room.wolfVotes)) {
    if (targetId === playerId) delete room.wolfVotes[wolfId];
  }
  delete room.voteState.votes[playerId];
  // Remove stale votes targeting the departed player
  for (const [voterId, targetId] of Object.entries(room.voteState.votes)) {
    if (targetId === playerId) {
      delete room.voteState.votes[voterId];
    }
  }
  // Remove from revote tie list
  if (room.voteState.revoteFromTie) {
    room.voteState.revoteFromTie = room.voteState.revoteFromTie.filter((id) => id !== playerId);
    if (room.voteState.revoteFromTie.length === 0) {
      room.voteState.revoteFromTie = null;
    }
  }
  updateHostIfNeeded(room);

  // If no players remain, tear the empty room down immediately so it does
  // not linger in the admin room list. Notify admin observers and delete.
  if (!Object.keys(room.players).length) {
    notifyAdminObserversRoomClosed(room.code, io);
    deleteRoom(room.code);
    return true;
  }

  // --- Game flow continuation after player removal ---
  // If the game hasn't started yet or already ended, just broadcast
  if (room.phase === 'lobby' || room.phase === 'ended') {
    broadcastRoom(room, io);
    return false;
  }

  // Clear timers for awaiting actions that belonged to this player
  if (room.awaitingHunterShot === playerId) {
    room.awaitingHunterShot = null;
    if (room.hunterShotTimer) {
      clearTimeout(room.hunterShotTimer);
      room.hunterShotTimer = null;
    }
    room.hunterShotEndsAt = null;
    // Process remaining hunter/mayor queues
    if (!startNextHunterShot(room, (r) => broadcastRoom(r, io), io)) {
      if (!startNextMayorSelection(room, (r) => broadcastRoom(r, io), io)) {
        checkWinners(room);
      }
    }
  }
  if (room.awaitingMayorSelection === playerId) {
    room.awaitingMayorSelection = null;
    if (room.mayorSelectionTimer) {
      clearTimeout(room.mayorSelectionTimer);
      room.mayorSelectionTimer = null;
    }
    if (!startNextMayorSelection(room, (r) => broadcastRoom(r, io), io)) {
      if (!startNextHunterShot(room, (r) => broadcastRoom(r, io), io)) {
        checkWinners(room);
      }
    }
  }

  // A vote that is complete without the removed player is resolved first: its
  // outcome (e.g. the Joker voted out, a Mayor elected) counts before parity.
  if (wasAlive && room.phase === 'day' && !room.phaseTransition && !room.awaitingHunterShot) {
    tryResolveDayVote(room, (r) => broadcastRoom(r, io), io);
  }
  if (wasAlive && room.phase === 'mayor') {
    tryResolveMayorVote(room, (r) => broadcastRoom(r, io));
  }

  // Check win conditions after removing the player. A pending Hunter shot and
  // an already fixed night attack / poison come first: their resolution checks
  // the winner afterwards. If nobody is left, the draw is decided at once.
  const anyoneAlive = Object.values(room.players).some((p) => p.alive);
  // wolfTarget stays set after the night resolved, so only wait before it.
  const nightActionPending =
    room.phase === 'night' &&
    room.phaseStep !== 'resolve' &&
    !room.phaseTransition &&
    (!!room.wolfTarget || !!room.poisonTarget);
  if (!room.winner && (!anyoneAlive || (!room.awaitingHunterShot && !nightActionPending))) {
    checkWinners(room);
  }
  if (room.winner) {
    broadcastRoom(room, io);
    return false;
  }

  // If the removed player was the last pending hunter/mayor action and no
  // winner was declared, resume the phase that was paused for that prompt.
  // A living player leaving mid-vote is not a prompt owner: the vote must
  // be re-evaluated with the remaining players instead of being skipped.
  if (wasPromptOwner && !room.awaitingHunterShot && !room.awaitingMayorSelection) {
    if (room.phase === 'night' && room.phaseStep === 'resolve') {
      schedulePhaseTransition(room, 'nightToDay', (r) => broadcastRoom(r, io));
    } else if (room.phase === 'day') {
      room.dayVoteResolved = true;
    }
  }

  // Continue game flow based on current phase if the departed player was alive
  if (wasAlive) {
    if (room.phase === 'night') {
      // If the departing player was the active night role, advance the step
      if (playerPhaseStep === 'wolves' && playerRole === 'werewolf') {
        tryFinalizeWolfVote(room, (r) => broadcastRoom(r, io), io);
      } else if (playerPhaseStep === 'seer' && playerRole === 'seer') {
        room.seerActed = true;
        room.seerAwaitingDismiss = false;
        scheduleNightStep(room, 'witch', (r) => broadcastRoom(r, io), io);
      } else if (playerPhaseStep === 'witch' && playerRole === 'witch') {
        scheduleNightStep(room, 'guard', (r) => broadcastRoom(r, io), io);
      } else if (playerPhaseStep === 'guard' && playerRole === 'guard') {
        room.guardActed = true;
        scheduleNightStep(room, 'harlot', (r) => broadcastRoom(r, io), io);
      } else if (playerPhaseStep === 'harlot' && playerRole === 'harlot') {
        room.harlotActed = true;
        scheduleNightStep(room, 'resolve', (r) => broadcastRoom(r, io), io);
      }
    }

    // After Amor chose, the running Lovers popup is kept (not restarted).
    if (room.phase === 'armor' && playerRole === 'armor' && room.phaseTransition !== 'postArmor') {
      addLog(
        room,
        'Armor left the game. Skipping armor phase.',
        null,
        localizedMessage('server.logs.armorLeft')
      );
      schedulePhaseTransition(room, 'postArmor', (r) => broadcastRoom(r, io));
    }
  }

  // The departed player no longer blocks the Lovers or role popup.
  if (
    tryFinishLoversReveal(room, (r) => broadcastRoom(r, io)) ||
    tryFinishRoleReveal(room, (r) => broadcastRoom(r, io))
  ) {
    return false;
  }
  broadcastRoom(room, io);
  return false;
}

function setupSocketHandlers(
  io: Namespace<ClientToServerEvents, ServerToClientEvents>,
  socket: Socket<ClientToServerEvents, ServerToClientEvents>
) {
  socket.on('createRoom', ({ name }, cb) => {
    const cleanName = sanitizeName(name);
    if (!cleanName) return cb?.(errorResponse('Name required', 'server.errors.nameRequired'));
    const ref = getSocketIndex(socket.id);
    const existing = ref && getRoom(ref.roomCode);
    const host = existing?.hostId ? existing.players[existing.hostId] : undefined;
    if (existing?.phase === 'lobby' && host?.socketId === socket.id && host.name === cleanName) {
      return cb?.({ roomCode: existing.code, playerId: host.id, resumeToken: host.resumeToken });
    }
    detachSocketFromRoom(io, socket.id, 'left the room');
    const { room, player } = createRoom(cleanName, socket.id, createPlayer);
    setSocketIndex(socket.id, room.code, player.id);
    cb?.({ roomCode: room.code, playerId: player.id, resumeToken: player.resumeToken });
    broadcastRoom(room, io);
  });

  socket.on('joinRoom', ({ name, code }, cb) => {
    const cleanName = sanitizeName(name);
    if (!cleanName) return cb?.(errorResponse('Name required', 'server.errors.nameRequired'));
    const room = getRoom(code?.toUpperCase());
    if (!room) return cb?.(errorResponse('Room not found', 'server.errors.roomNotFound'));
    if (room.phase !== 'lobby') {
      return cb?.(errorResponse('Game already started', 'server.errors.gameAlreadyStarted'));
    }
    const sameName = Object.values(room.players).find((p) => p.name === cleanName);
    if (sameName?.socketId === socket.id) {
      // The form can be submitted again before the first join's snapshot arrives.
      return cb?.({
        roomCode: room.code,
        playerId: sameName.id,
        resumeToken: sameName.resumeToken,
      });
    }
    if (sameName) {
      return cb?.(errorResponse('Name already taken', 'server.errors.nameAlreadyTaken'));
    }
    detachSocketFromRoom(io, socket.id, 'left the room');
    const player = createPlayer(cleanName, socket.id, false);
    room.players[player.id] = player;
    setSocketIndex(socket.id, room.code, player.id);
    updateHostIfNeeded(room);
    cb?.({ roomCode: room.code, playerId: player.id, resumeToken: player.resumeToken });
    broadcastRoom(room, io);
  });

  socket.on('resumePlayer', ({ roomCode, playerId, resumeToken }, cb) => {
    const room = getRoom(roomCode);
    if (!room) return cb?.(errorResponse('Room not found', 'server.errors.roomNotFound'));
    const player = room.players[playerId];
    if (!player) return cb?.(errorResponse('Player not in room', 'server.errors.playerNotInRoom'));
    if (!player.resumeToken) {
      return cb?.(errorResponse('Invalid session', 'server.errors.invalidSession'));
    }
    if (!resumeToken || resumeToken !== player.resumeToken) {
      return cb?.(errorResponse('Invalid session', 'server.errors.invalidSession'));
    }
    const existingRef = getSocketIndex(socket.id);
    if (existingRef && (existingRef.roomCode !== roomCode || existingRef.playerId !== playerId)) {
      detachSocketFromRoom(io, socket.id, 'left the room');
    }
    // Only a validated resume may cancel the player's disconnect grace timer.
    cancelPendingDisconnect(playerId);
    if (player.socketId && player.socketId !== socket.id) {
      const previousSocketId = player.socketId;
      const previousSocket = io.sockets.get(previousSocketId);
      if (previousSocket) {
        // A handoff, not a leave: the player is never marked disconnected, so
        // the role / Lovers popup quorum cannot finish in between.
        deleteSocketIndex(previousSocketId);
        previousSocket.disconnect(true);
      }
    }
    player.socketId = socket.id;
    player.connected = true;
    setSocketIndex(socket.id, roomCode, playerId);
    updateHostIfNeeded(room);
    cb?.({ ok: true });
    // The returning player may complete a popup quorum (e.g. everyone else is
    // offline and they had confirmed); only now, after the rebind, check it.
    if (
      !tryFinishLoversReveal(room, (r) => broadcastRoom(r, io)) &&
      !tryFinishRoleReveal(room, (r) => broadcastRoom(r, io))
    ) {
      broadcastRoom(room, io);
    }
    if (room.awaitingHunterShot === playerId && player.role === 'hunter' && !player.alive) {
      socket.emit('hunterPrompt', { roomCode: room.code });
    }
  });

  socket.on('updateRoleConfig', ({ roomCode, playerId, config }) => {
    const room = getRoom(roomCode);
    if (!room) return;
    if (!getPlayerForSocket(room, playerId, socket.id)) return;
    if (room.hostId !== playerId) return;
    if (room.phase !== 'lobby') return;
    room.roleConfig = normalizeRoleConfig(config, room.roleConfig);
    if (config.passiveRoles) {
      room.passiveRoleConfig = normalizePassiveRoleConfig(
        config.passiveRoles,
        room.passiveRoleConfig
      );
    }
    if (typeof config.discussionTimerSeconds === 'number') {
      const clamped = Math.floor(config.discussionTimerSeconds);
      room.discussionTimerSeconds = Number.isFinite(clamped) && clamped >= 0 ? clamped : 0;
    }
    broadcastRoom(room, io);
  });

  socket.on('startGame', ({ roomCode, playerId }, cb) => {
    const room = getRoom(roomCode);
    if (!room) return cb?.(errorResponse('Room missing', 'server.errors.roomMissing'));
    if (!getPlayerForSocket(room, playerId, socket.id)) {
      return cb?.(errorResponse('Player missing', 'server.errors.playerMissing'));
    }
    if (room.hostId !== playerId) {
      return cb?.(errorResponse('Only host can start', 'server.errors.onlyHostStart'));
    }
    if (room.phase !== 'lobby') {
      return cb?.(errorResponse('Already started', 'server.errors.alreadyStarted'));
    }
    const validation = validateCounts(room);
    if ('error' in validation) return cb?.(validation);
    assignRoles(room);
    room.phase = 'roleReveal';
    room.phaseStep = null;
    room.dayCount = 0;
    room.lastNightDeaths = [];
    room.voteState = createVoteState();
    cb?.({ ok: true });
    addLog(
      room,
      'Roles assigned. Secret information has been delivered.',
      null,
      localizedMessage('server.logs.rolesAssigned')
    );
    // Everyone sees a role popup; "Got it" marks them ready (max 30s).
    startRoleRevealTimer(room, (r) => broadcastRoom(r, io));
    broadcastRoom(room, io);
  });

  socket.on('markReady', ({ roomCode, playerId }, cb) => {
    const room = getRoom(roomCode);
    if (!room) return cb?.(errorResponse('Room missing', 'server.errors.roomMissing'));
    // The role popup ends when everyone confirmed or after the timeout.
    if (room.phase !== 'roleReveal' || room.phaseTransition) {
      return cb?.(errorResponse('Not in roleReveal phase', 'server.errors.notRoleReveal'));
    }
    const player = room.players[playerId];
    if (!player) return cb?.(errorResponse('Player missing', 'server.errors.playerMissing'));
    if (player.socketId !== socket.id) {
      return cb?.(errorResponse('Socket mismatch', 'server.errors.socketMismatch'));
    }
    player.ready = true;
    if (!tryFinishRoleReveal(room, (r) => broadcastRoom(r, io))) {
      broadcastRoom(room, io);
    }
    cb?.({ ok: true });
  });

  socket.on('selectMayor', ({ roomCode, playerId, targetId }) => {
    const room = getRoom(roomCode);
    if (!room) return;
    const player = room.players[playerId];
    if (!player) return;
    if (player.socketId !== socket.id) return;

    // Mayor succession - dying mayor selects successor
    if (room.awaitingMayorSelection !== playerId) return;
    const target = room.players[targetId];
    if (!target || !target.alive) return;
    if (room.mayorSelectionTimer) {
      clearTimeout(room.mayorSelectionTimer);
      room.mayorSelectionTimer = null;
    }
    room.mayorId = targetId;
    addLog(
      room,
      `${target.name} has been appointed as the new Mayor by ${player.name}.`,
      `${target.name} has been appointed as the new Mayor.`,
      localizedMessage('server.logs.mayorSelected', {
        selector: player.name,
        successor: target.name,
      }),
      localizedMessage('server.logs.mayorSelectedPublic', {
        successor: target.name,
      })
    );
    room.awaitingMayorSelection = null;

    // Check if there are more mayor selections pending
    if (startNextMayorSelection(room, (r) => broadcastRoom(r, io), io)) {
      return;
    }

    // Continue with hunter shots if any are pending
    if (startNextHunterShot(room, (r) => broadcastRoom(r, io), io)) {
      return;
    }

    // Check win conditions and continue
    checkWinners(room);
    if (!room.winner && !room.awaitingHunterShot && !room.awaitingMayorSelection) {
      if (room.phase === 'day') {
        // Mark vote as resolved; host must manually proceed to night
        room.dayVoteResolved = true;
      } else if (room.phase === 'night' && room.phaseStep === 'resolve') {
        // Resume night->day transition after mayor succession during night
        schedulePhaseTransition(room, 'nightToDay', (r) => broadcastRoom(r, io));
      }
    }
    broadcastRoom(room, io);
  });

  socket.on('submitMayorVote', ({ roomCode, playerId, targetId }) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'mayor') return;
    if (room.mayorId || room.phaseTransition === 'postMayor') return;
    const player = room.players[playerId];
    if (!player || !player.alive) return;
    if (player.socketId !== socket.id) return;
    if (room.voteState.votes[playerId] !== undefined) return;
    if (
      room.voteState.revoteFromTie &&
      targetId &&
      !room.voteState.revoteFromTie.includes(targetId)
    ) {
      return;
    }
    if (!targetId) return;
    if (!room.players[targetId]?.alive) return;
    room.voteState.votes[playerId] = targetId;
    if (!tryResolveMayorVote(room, (r) => broadcastRoom(r, io))) {
      broadcastRoom(room, io);
    }
  });

  socket.on('submitArmor', ({ roomCode, playerId, targets }) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'armor') return;
    const player = getPlayerForSocket(room, playerId, socket.id);
    if (!player || player.role !== 'armor' || !player.alive) return;
    // One choice per game: also after a Lover left and the couple dissolved.
    if (room.lovers || room.phaseTransition) return;
    if (!Array.isArray(targets) || targets.length !== 2) return;
    const [a, b] = targets;
    // Prevent selecting same player twice or armor selecting themselves
    if (a === b || a === playerId || b === playerId) return;
    const targetA = room.players[a];
    const targetB = room.players[b];
    if (!targetA || !targetB || !targetA.alive || !targetB.alive) return;
    room.lovers = { aId: a, bId: b };
    notifyLovers(room);
    addLog(
      room,
      `${player.name} linked two souls together as Lovers.`,
      'The Lovers have been chosen.',
      localizedMessage('server.logs.loversChosen', { name: player.name }),
      localizedMessage('server.logs.loversChosenPublic')
    );
    // A mixed couple can already outnumber everyone else (players left earlier).
    checkWinners(room);
    if (room.winner) {
      broadcastRoom(room, io);
      return;
    }
    schedulePhaseTransition(room, 'postArmor', (r) => broadcastRoom(r, io));
  });

  socket.on('acknowledgeLovers', ({ roomCode, playerId }) => {
    const room = getRoom(roomCode);
    if (!room || room.phaseTransition !== 'postArmor' || !room.lovers) return;
    if (!getPlayerForSocket(room, playerId, socket.id)) return;
    if (!room.loversAcknowledged.includes(playerId)) {
      room.loversAcknowledged.push(playerId);
    }
    if (!tryFinishLoversReveal(room, (r) => broadcastRoom(r, io))) {
      broadcastRoom(room, io);
    }
  });

  socket.on('submitWolfVote', ({ roomCode, playerId, targetId }) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'night' || room.phaseStep !== 'wolves') return;
    const player = getPlayerForSocket(room, playerId, socket.id);
    if (!player || player.role !== 'werewolf' || !player.alive) return;
    // Allow wolves to change their vote (by checking only for having voted before)
    // If vote is not undefined, they've already submitted a vote
    const alreadyVoted = room.wolfVotes[playerId] !== undefined;
    // Werewolves always pick a living non-Werewolf victim (no abstaining).
    if (typeof targetId !== 'string' || !room.players[targetId]?.alive) return;
    if (room.players[targetId]?.role === 'werewolf') return;
    room.wolfVotes[playerId] = targetId;
    // Inform wolves when they update their vote
    if (alreadyVoted) {
      const target = room.players[targetId].name;
      addLog(
        room,
        `${player.name} changed their wolf vote to ${target}.`,
        null,
        localizedMessage('server.logs.wolfVoteChangedTarget', { name: player.name, target }),
        null,
        // Night-action narration: a public entry would reveal the Werewolf.
        true
      );
    }
    if (!tryFinalizeWolfVote(room, (r) => broadcastRoom(r, io), io)) {
      broadcastRoom(room, io);
    }
  });

  socket.on('submitSeerInspect', ({ roomCode, playerId, targetId }, cb) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'night' || room.phaseStep !== 'seer') {
      return cb?.(errorResponse('Invalid room or phase', 'server.errors.invalidRoomOrPhase'));
    }
    const player = getPlayerForSocket(room, playerId, socket.id);
    if (!player || player.role !== 'seer' || !player.alive) {
      return cb?.(errorResponse('Invalid player', 'server.errors.invalidPlayer'));
    }
    if (room.seerActed || room.seerAwaitingDismiss) {
      return cb?.(
        errorResponse('Seer has already inspected this night', 'server.errors.seerAlreadyActed')
      );
    }
    if (targetId === playerId) {
      return cb?.(errorResponse('Cannot inspect yourself', 'server.errors.cannotInspectSelf'));
    }
    const target = room.players[targetId];
    if (!target || !target.alive) {
      return cb?.(errorResponse('Invalid target', 'server.errors.invalidTarget'));
    }
    const result = target.role === 'werewolf' ? 'Werewolf' : 'Not Werewolf';
    player.seerResult = { name: target.name, result };
    cb?.({ ok: true, name: target.name, result });
    room.seerActed = true;
    room.seerAwaitingDismiss = true;
    startSeerResultTimer(room, (r) => broadcastRoom(r, io), io);
    addLog(
      room,
      `Seer inspected ${target.name} (${result}).`,
      null,
      localizedMessage('server.logs.seerInspected', { target: target.name, result }),
      null,
      true
    );
    broadcastRoom(room, io);
  });

  socket.on('seerContinue', ({ roomCode, playerId }) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'night' || room.phaseStep !== 'seer') return;
    const player = getPlayerForSocket(room, playerId, socket.id);
    if (!player || player.role !== 'seer' || !player.alive) return;
    if (!room.seerAwaitingDismiss) return;
    room.seerAwaitingDismiss = false;
    advanceNightStep(room, (r) => broadcastRoom(r, io), io);
  });

  socket.on('submitWitchDecision', ({ roomCode, playerId, action, targetId }, cb) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'night' || room.phaseStep !== 'witch') {
      return cb?.(errorResponse('Invalid room or phase', 'server.errors.invalidRoomOrPhase'));
    }
    const player = getPlayerForSocket(room, playerId, socket.id);
    if (!player || player.role !== 'witch' || !player.alive) {
      return cb?.(errorResponse('Invalid player', 'server.errors.invalidPlayer'));
    }
    const accepted = handleWitchDecision(
      room,
      playerId,
      action,
      targetId ?? null,
      (r) => broadcastRoom(r, io),
      io
    );
    cb?.(accepted ? { ok: true } : errorResponse('Invalid target', 'server.errors.invalidTarget'));
  });

  socket.on('submitGuardProtection', ({ roomCode, playerId, targetId }, cb) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'night' || room.phaseStep !== 'guard') {
      return cb?.(errorResponse('Invalid room or phase', 'server.errors.invalidRoomOrPhase'));
    }

    const player = getPlayerForSocket(room, playerId, socket.id);
    if (!player || player.role !== 'guard' || !player.alive) {
      return cb?.(errorResponse('Invalid player', 'server.errors.invalidPlayer'));
    }

    if (targetId === playerId) {
      return cb?.(errorResponse('Cannot protect yourself', 'server.errors.cannotProtectSelf'));
    }

    // Check consecutive protection rule
    if (room.lastGuardedTarget && room.lastGuardedTarget === targetId) {
      return cb?.(
        errorResponse(
          'Cannot protect the same player two nights in a row',
          'server.errors.cannotProtectSame'
        )
      );
    }

    const target = room.players[targetId];
    if (!target || !target.alive) {
      return cb?.(errorResponse('Invalid target', 'server.errors.invalidTarget'));
    }

    room.guardedTarget = targetId;
    room.guardActed = true;
    cb?.({ ok: true });
    addLog(
      room,
      `Guard protected ${target.name}.`,
      null,
      localizedMessage('server.logs.guardProtected', { target: target.name }),
      null,
      true
    );

    advanceNightStep(room, (r) => broadcastRoom(r, io), io);
  });

  socket.on('submitHarlotVisit', ({ roomCode, playerId, targetId }, cb) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'night' || room.phaseStep !== 'harlot') {
      return cb?.(errorResponse('Invalid room or phase', 'server.errors.invalidRoomOrPhase'));
    }

    const player = getPlayerForSocket(room, playerId, socket.id);
    if (!player || player.role !== 'harlot' || !player.alive) {
      return cb?.(errorResponse('Invalid player', 'server.errors.invalidPlayer'));
    }

    // Choosing herself means the Harlot stays at home tonight.
    const target = room.players[targetId];
    if (!target || !target.alive) {
      return cb?.(errorResponse('Invalid target', 'server.errors.invalidTarget'));
    }
    if (targetId !== playerId && room.lastHarlotVisitedTarget === targetId) {
      return cb?.(
        errorResponse(
          'Cannot visit the same player two nights in a row',
          'server.errors.cannotVisitSame'
        )
      );
    }

    room.harlotVisitedTarget = targetId;
    room.harlotActed = true;
    cb?.({ ok: true });
    const stayedHome = targetId === playerId;
    addLog(
      room,
      stayedHome ? 'Harlot stayed home.' : `Harlot visited ${target.name}.`,
      null,
      stayedHome
        ? localizedMessage('server.logs.harlotStayedHome')
        : localizedMessage('server.logs.harlotVisited', { target: target.name }),
      null,
      true
    );

    advanceNightStep(room, (r) => broadcastRoom(r, io), io);
  });

  socket.on('hostSkipStep', ({ roomCode, playerId }) => {
    const room = getRoom(roomCode);
    if (!room || room.hostId !== playerId) return;
    if (!getPlayerForSocket(room, playerId, socket.id)) return;
    if (
      room.phase !== 'night' &&
      room.phase !== 'mayor' &&
      room.phase !== 'armor' &&
      !room.phaseTransition &&
      !room.awaitingHunterShot &&
      !room.awaitingMayorSelection
    )
      return;

    if (room.awaitingMayorSelection) {
      if (room.mayorId === room.awaitingMayorSelection) room.mayorId = null;
      room.awaitingMayorSelection = null;
      if (room.mayorSelectionTimer) {
        clearTimeout(room.mayorSelectionTimer);
        room.mayorSelectionTimer = null;
      }
      if (startNextMayorSelection(room, (r) => broadcastRoom(r, io), io)) {
        return;
      }
      if (startNextHunterShot(room, (r) => broadcastRoom(r, io), io)) {
        return;
      }
      if (!room.winner) {
        checkWinners(room);
      }
      resumeAfterPendingActions(room, (r) => broadcastRoom(r, io));
      broadcastRoom(room, io);
      return;
    }

    if (room.awaitingHunterShot) {
      room.awaitingHunterShot = null;
      if (room.hunterShotTimer) {
        clearTimeout(room.hunterShotTimer);
        room.hunterShotTimer = null;
      }
      room.hunterShotEndsAt = null;
      if (startNextHunterShot(room, (r) => broadcastRoom(r, io), io)) {
        return;
      }
      // A Mayor who died with the Hunter still picks a successor.
      if (startNextMayorSelection(room, (r) => broadcastRoom(r, io), io)) {
        return;
      }
      if (!room.winner) {
        checkWinners(room);
      }
      resumeAfterPendingActions(room, (r) => broadcastRoom(r, io));
      broadcastRoom(room, io);
      return;
    }

    if (room.phaseStep === 'transition' && room.nextNightStep) {
      clearRoomTimers(room);
      const step = room.nextNightStep;
      room.phaseStep = step;
      room.nextNightStep = null;
      if (step === 'resolve') {
        resolveNight(room, (r: typeof room) => broadcastRoom(r, io), io);
      } else if (step === 'seer' || step === 'witch' || step === 'guard' || step === 'harlot') {
        advanceNightStep(room, (r) => broadcastRoom(r, io), io);
      } else {
        broadcastRoom(room, io);
      }
      return;
    }

    if (room.phaseTransition) {
      if (room.phaseTimer) {
        clearTimeout(room.phaseTimer);
        room.phaseTimer = null;
      }
      const kind = room.phaseTransition;
      room.phaseTransition = null;
      if (kind === 'nightToDay') {
        beginDay(room);
        broadcastRoom(room, io);
        return;
      }
      if (kind === 'dayToNight') {
        startNight(room);
        broadcastRoom(room, io);
        return;
      }
      if (kind === 'postReveal') {
        advanceFromReveal(room, (r) => broadcastRoom(r, io));
        return;
      }
      if (kind === 'postMayor') {
        advanceFromMayor(room, (r) => broadcastRoom(r, io));
        return;
      }
      if (kind === 'postArmor') {
        startFirstNight(room);
        broadcastRoom(room, io);
        return;
      }
      return;
    }

    if (room.phase === 'mayor') {
      tryResolveMayorVote(room, (r) => broadcastRoom(r, io), { allowEarly: true });
      return;
    }

    if (room.phase === 'armor') {
      addLog(
        room,
        'Armor selection skipped. Moving to night.',
        null,
        localizedMessage('server.logs.armorSkipped')
      );
      schedulePhaseTransition(room, 'postArmor', (r) => broadcastRoom(r, io));
      return;
    }

    if (room.phaseStep === 'wolves') {
      const livingWolves = Object.values(room.players).filter(
        (p) => p.role === 'werewolf' && p.alive
      );
      if (livingWolves.length === 0) {
        room.wolfTarget = null;
        scheduleNightStep(room, 'seer', (r: typeof room) => broadcastRoom(r, io), io);
        return;
      }
      livingWolves.forEach((wolf) => {
        if (room.wolfVotes[wolf.id] === undefined || room.wolfVotes[wolf.id] === null) {
          room.wolfVotes[wolf.id] = null;
        }
      });
      tryFinalizeWolfVote(room, (r) => broadcastRoom(r, io), io);
      return;
    }

    if (room.phaseStep === 'seer') {
      room.seerActed = true;
      room.seerAwaitingDismiss = false;
      scheduleNightStep(room, 'witch', (r: typeof room) => broadcastRoom(r, io), io);
      return;
    }

    if (room.phaseStep === 'witch') {
      handleWitchDecision(room, null, 'skip', null, (r) => broadcastRoom(r, io), io);
      return;
    }

    if (room.phaseStep === 'guard') {
      room.guardActed = true;
      scheduleNightStep(room, 'harlot', (r: typeof room) => broadcastRoom(r, io), io);
      return;
    }

    if (room.phaseStep === 'harlot') {
      room.harlotActed = true;
      scheduleNightStep(room, 'resolve', (r: typeof room) => broadcastRoom(r, io), io);
      return;
    }
  });

  socket.on('submitDayVote', ({ roomCode, playerId, targetId }) => {
    const room = getRoom(roomCode);
    if (
      !room ||
      room.phase !== 'day' ||
      room.dayVoteResolved ||
      room.phaseTransition ||
      room.awaitingHunterShot ||
      room.awaitingMayorSelection
    ) {
      return;
    }
    if (isDiscussionLocked(room)) return;
    const player = room.players[playerId];
    if (!player || !player.alive) return;
    if (player.socketId !== socket.id) return;
    if (room.voteState.votes[playerId] !== undefined) return;
    // Only null (abstain) or a living player counts as a vote; anything else
    // (no selection, an empty string, an unknown id) is rejected.
    if (targetId !== null && (typeof targetId !== 'string' || !room.players[targetId]?.alive)) {
      return;
    }
    if (
      room.voteState.revoteFromTie &&
      targetId &&
      !room.voteState.revoteFromTie.includes(targetId)
    ) {
      return;
    }
    room.voteState.votes[playerId] = targetId;
    if (!tryResolveDayVote(room, (r) => broadcastRoom(r, io), io)) {
      broadcastRoom(room, io);
    }
  });

  socket.on('hostFinalizeDayVote', ({ roomCode, playerId }) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'day') return;
    if (room.hostId !== playerId) return;
    if (!getPlayerForSocket(room, playerId, socket.id)) return;
    if (
      room.dayVoteResolved ||
      room.phaseTransition ||
      room.awaitingHunterShot ||
      room.awaitingMayorSelection
    ) {
      return;
    }
    if (isDiscussionLocked(room)) return;
    tryResolveDayVote(room, (r) => broadcastRoom(r, io), io, { allowEarly: true });
  });

  socket.on('hostProceedToNight', ({ roomCode, playerId }) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'day') return;
    if (room.hostId !== playerId) return;
    if (!getPlayerForSocket(room, playerId, socket.id)) return;
    if (
      !room.dayVoteResolved ||
      room.phaseTransition ||
      room.awaitingHunterShot ||
      room.awaitingMayorSelection
    ) {
      return;
    }
    // Check if game has already ended before transitioning
    if (room.winner) {
      broadcastRoom(room, io);
      return;
    }
    // Check win conditions before starting the night
    checkWinners(room);
    if (room.winner) {
      broadcastRoom(room, io);
      return;
    }
    holdDayToNightTransition(room, (r) => broadcastRoom(r, io));
  });

  socket.on('hostFinalizeMayorVote', ({ roomCode, playerId }) => {
    const room = getRoom(roomCode);
    if (!room || room.phase !== 'mayor') return;
    if (room.hostId !== playerId) return;
    if (!getPlayerForSocket(room, playerId, socket.id)) return;
    tryResolveMayorVote(room, (r) => broadcastRoom(r, io), { allowEarly: true });
  });

  socket.on('hunterShoot', ({ roomCode, playerId, targetId }) => {
    const room = getRoom(roomCode);
    if (!room) return;
    const player = room.players[playerId];
    if (!player || player.role !== 'hunter') return;
    if (player.socketId !== socket.id) return;
    if (room.awaitingHunterShot !== playerId) return;
    const target = room.players[targetId];
    if (!target || !target.alive) return;
    if (room.hunterShotTimer) {
      clearTimeout(room.hunterShotTimer);
      room.hunterShotTimer = null;
    }
    room.hunterShotEndsAt = null;
    queueDeath(room, targetId, 'shot by Hunter');
    room.awaitingHunterShot = null;
    const context = room.phase === 'night' ? 'night' : room.phase === 'day' ? 'day' : 'general';
    resolveDeaths(room, context, (r) => broadcastRoom(r, io), io);
    if (startNextHunterShot(room, (r) => broadcastRoom(r, io), io)) {
      return;
    }
    // After all hunter shots, check for mayor succession
    if (startNextMayorSelection(room, (r: Room) => broadcastRoom(r, io), io)) {
      return;
    }
    resumeAfterPendingActions(room, (r) => broadcastRoom(r, io));
    broadcastRoom(room, io);
  });

  socket.on('restartGame', ({ roomCode, playerId }) => {
    const room = getRoom(roomCode);
    if (!room || room.hostId !== playerId) return;
    if (!getPlayerForSocket(room, playerId, socket.id)) return;
    if (room.phase !== 'ended') return;
    clearRoomTimers(room);
    room.phase = 'lobby';
    room.phaseStep = null;
    room.dayCount = 0;
    room.mayorId = null;
    room.awaitingMayorSelection = null;
    room.mayorSelectionQueue = [];
    room.mayorSelectionTimer = null;
    room.lovers = null;
    room.witchState = { healAvailable: true, poisonAvailable: true };
    room.wolfVotes = {};
    room.wolfTarget = null;
    room.healedTarget = null;
    room.poisonTarget = null;
    room.seerActed = false;
    room.seerAwaitingDismiss = false;
    room.guardedTarget = null;
    room.lastGuardedTarget = null;
    room.guardActed = false;
    room.harlotVisitedTarget = null;
    room.lastHarlotVisitedTarget = null;
    room.harlotActed = false;
    room.jesusReturnDay = null;
    room.voteState = createVoteState();
    room.pendingDeaths = [];
    room.winner = null;
    room.lastNightDeaths = [];
    room.lastDayDeaths = [];
    room.lastDayMessage = null;
    room.lastDayMessageI18n = null;
    room.awaitingHunterShot = null;
    room.dayVoteResolved = false;
    room.discussionEndsAt = null;
    room.logs = [];
    room.nextNightStep = null;
    room.phaseTransition = null;
    room.phaseTimer = null;
    room.transitionTimer = null;
    room.hunterShotTimer = null;
    room.hunterShotEndsAt = null;
    room.hunterShotQueue = [];
    room.loversAcknowledged = [];
    room.loversRevealEndsAt = null;
    room.roleRevealEndsAt = null;
    Object.values(room.players).forEach((player) => {
      player.role = null;
      player.team = null;
      player.alive = true;
      player.ready = false;
      player.seerResult = null;
    });
    addLog(room, 'Game reset. Back to lobby.', null, localizedMessage('server.logs.gameReset'));
    broadcastRoom(room, io);
  });

  socket.on('kickPlayer', ({ roomCode, playerId, targetId }, cb) => {
    const room = getRoom(roomCode);
    if (!room) return cb?.(errorResponse('Room not found', 'server.errors.roomNotFound'));
    if (room.phase !== 'lobby') {
      return cb?.(errorResponse('Can only kick during lobby', 'server.errors.canOnlyKickLobby'));
    }
    if (!getPlayerForSocket(room, playerId, socket.id)) {
      return cb?.(errorResponse('Player not found', 'server.errors.playerNotFound'));
    }
    if (room.hostId !== playerId) {
      return cb?.(errorResponse('Only host can kick players', 'server.errors.onlyHostKick'));
    }
    if (playerId === targetId) {
      return cb?.(errorResponse('Cannot kick yourself', 'server.errors.cannotKickSelf'));
    }
    const target = room.players[targetId];
    if (!target) return cb?.(errorResponse('Target not found', 'server.errors.targetNotFound'));

    addLog(
      room,
      `${target.name} was kicked from the room.`,
      null,
      localizedMessage('server.logs.kicked', { name: target.name })
    );
    // Disconnect the kicked player's socket
    if (target.socketId) {
      const targetSocket = io.sockets.get(target.socketId);
      deleteSocketIndex(target.socketId);
      if (targetSocket) {
        targetSocket.emit('kicked');
        targetSocket.disconnect(true);
      }
    }
    delete room.players[targetId];
    updateHostIfNeeded(room);
    cb?.({ ok: true });
    broadcastRoom(room, io);
  });

  socket.on('leaveRoom', ({ roomCode, playerId }, cb) => {
    const room = getRoom(roomCode);
    if (!room) return cb?.(errorResponse('Room not found', 'server.errors.roomNotFound'));
    const player = getPlayerForSocket(room, playerId, socket.id);
    if (!player) return cb?.(errorResponse('Player not found', 'server.errors.playerNotFound'));

    addLog(
      room,
      `${player.name} left the game.`,
      null,
      localizedMessage('server.logs.leftGame', { name: player.name })
    );
    deleteSocketIndex(socket.id);
    removePlayerFromGame(io, room, playerId);
    cb?.({ ok: true });
  });

  socket.on('closeSession', ({ roomCode, playerId }, cb) => {
    const room = getRoom(roomCode);
    if (!room) return cb?.(errorResponse('Room not found', 'server.errors.roomNotFound'));
    if (!getPlayerForSocket(room, playerId, socket.id)) {
      return cb?.(errorResponse('Player not found', 'server.errors.playerNotFound'));
    }
    if (room.hostId !== playerId) {
      return cb?.(errorResponse('Only host can close the session', 'server.errors.onlyHostClose'));
    }

    // Cancel any pending disconnect grace timers for all players in the room.
    for (const pid of Object.keys(room.players)) {
      cancelPendingDisconnect(pid);
    }

    // Notify all connected players before tearing down.
    for (const player of Object.values(room.players)) {
      if (player.socketId) {
        const playerSocket = io.sockets.get(player.socketId);
        if (playerSocket) {
          playerSocket.emit('roomClosed');
          deleteSocketIndex(player.socketId);
          playerSocket.disconnect(true);
        }
      }
    }

    // Also release any admin observers watching this room.
    notifyAdminObserversRoomClosed(roomCode, io);

    deleteRoom(roomCode);
    cb?.({ ok: true });
  });

  socket.on('requestState', ({ roomCode, playerId }) => {
    const room = getRoom(roomCode);
    if (!room) return;
    const player = room.players[playerId];
    if (!player) return;
    sendStateToPlayer(room, player, io);
  });

  socket.on('disconnect', () => {
    const ref = getSocketIndex(socket.id);
    if (!ref) return;
    // Remove the socket→player mapping immediately so no stale index persists.
    // The player state and broadcast are delayed to absorb brief mobile interruptions.
    deleteSocketIndex(socket.id);
    const { playerId, roomCode } = ref;
    const disconnectedSocketId = socket.id;
    cancelPendingDisconnect(playerId);
    const timer = setTimeout(() => {
      pendingDisconnects.delete(playerId);
      const room = getRoom(roomCode);
      if (!room) return;
      const player = room.players[playerId];
      // If the player reconnected in the meantime their socketId was updated — skip.
      if (!player || player.socketId !== disconnectedSocketId) return;
      player.connected = false;
      player.socketId = null;
      addLog(
        room,
        `${player.name} disconnected.`,
        null,
        localizedMessage('server.logs.disconnected', { name: player.name })
      );
      continueAfterDisconnect(io, room, player);
    }, RECONNECT_GRACE_MS);
    pendingDisconnects.set(playerId, timer);
  });
}

export { setupSocketHandlers };
