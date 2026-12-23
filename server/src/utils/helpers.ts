import type {
  LocalizedMessage,
  LocalizedMessageParams,
  Room,
  VoteState,
  Player,
} from '../../../core/src/types';
import type { ErrorResponse } from '../../../core/src/events';
import { ROLE_INFO, MAX_PLAYER_NAME_LENGTH } from '../config/constants';

function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return '';
  return name.trim().slice(0, MAX_PLAYER_NAME_LENGTH);
}

function shuffle<T>(arr: T[]) {
  if (process.env.E2E_TESTS === '1') {
    return [...arr];
  }
  const array = [...arr];
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j]!, array[i]!];
  }
  return array;
}

function createVoteState(): VoteState {
  return {
    votes: {},
    revoteFromTie: null,
  };
}

function localizedMessage(key: string, params?: LocalizedMessageParams): LocalizedMessage {
  return params ? { key, params } : { key };
}

function errorResponse(
  _error: string,
  key: string,
  params?: LocalizedMessageParams
): ErrorResponse {
  return { error: key, message: localizedMessage(key, params) };
}

function addLog(
  room: Room,
  text: string,
  publicText: string | null = null,
  message: LocalizedMessage | null = null,
  publicMessage: LocalizedMessage | null = null,
  deadOnly = false
) {
  room.logs.push({ ts: Date.now(), text, publicText, message, publicMessage, deadOnly });
}

/**
 * Whether day voting is currently locked behind the configured discussion
 * period. Returns true only while the discussion countdown is still running.
 */
function isDiscussionLocked(room: Room): boolean {
  return room.discussionEndsAt !== null && Date.now() < room.discussionEndsAt;
}

function clearRoomTimers(room: Room) {
  if (room.transitionTimer) {
    clearTimeout(room.transitionTimer);
    room.transitionTimer = null;
  }
  if (room.phaseTimer) {
    clearTimeout(room.phaseTimer);
    room.phaseTimer = null;
  }
  if (room.hunterShotTimer) {
    clearTimeout(room.hunterShotTimer);
    room.hunterShotTimer = null;
  }
  room.hunterShotEndsAt = null;
  room.mayorSelectionEndsAt = null;
  if (room.seerResultTimer) {
    clearTimeout(room.seerResultTimer);
    room.seerResultTimer = null;
  }
  room.seerResultEndsAt = null;
  if (room.mayorSelectionTimer) {
    clearTimeout(room.mayorSelectionTimer);
    room.mayorSelectionTimer = null;
  }
}

/**
 * Gets the display label for a player's role, with proper fallback behavior.
 *
 * @param player - The player whose role label to retrieve
 * @returns The role's display label from ROLE_INFO, or the role itself as fallback.
 *          Returns 'villager' if the player's role is null (e.g., during lobby phase).
 *
 * @remarks
 * This function centralizes the fallback logic for displaying player roles.
 * The 'villager' default is used because:
 * - Roles are null during the lobby phase before assignment
 * - Villager is the base role filled in when not enough special roles are configured
 * - It provides a safe, meaningful default for any edge cases
 */
function getPlayerRoleLabel(player: Player): string {
  const role = player.role ?? 'villager';
  return ROLE_INFO[role]?.label || role;
}

/** The dead Jesus who has not returned yet, or null. */
function getWaitingJesus(room: Room): Player | null {
  if (!room.jesusReturnDay || room.jesusReturnDay <= room.dayCount) return null;
  return Object.values(room.players).find((p) => p.role === 'jesus' && !p.alive) ?? null;
}

/** The dead Jesus if he returns when the next day begins, or null. */
function getJesusReturningNextMorning(room: Room): Player | null {
  return room.jesusReturnDay === room.dayCount + 1 ? getWaitingJesus(room) : null;
}

export {
  sanitizeName,
  shuffle,
  createVoteState,
  localizedMessage,
  errorResponse,
  addLog,
  isDiscussionLocked,
  clearRoomTimers,
  getPlayerRoleLabel,
  getWaitingJesus,
  getJesusReturningNextMorning,
};
