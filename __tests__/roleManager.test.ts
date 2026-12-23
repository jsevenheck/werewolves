import { DEFAULT_ROLE_CONFIG, ROLE_INFO } from '../server/src/config/constants';
import {
  normalizeRoleConfig,
  normalizePassiveRoleConfig,
  validateCounts,
  assignRoles,
} from '../server/src/managers/roleManager';
import type { Player, Room, RoleConfig } from '../core/src/types';

vi.mock('../server/src/utils/helpers', async () => ({
  ...(await vi.importActual<typeof import('../server/src/utils/helpers')>(
    '../server/src/utils/helpers'
  )),
  shuffle: (arr: unknown[]) => arr,
}));

const makePlayers = (count: number): Record<string, Player> => {
  const players: Record<string, Player> = {};
  for (let i = 0; i < count; i += 1) {
    const id = `p${i + 1}`;
    players[id] = {
      id,
      name: `Player ${i + 1}`,
      role: null,
      team: null,
      alive: true,
      connected: true,
      socketId: null,
      resumeToken: 'token',
      isHost: false,
      ready: false,
      seerResult: null,
    };
  }
  return players;
};

describe('roleManager', () => {
  test('normalizeRoleConfig preserves untouched roles from the existing base', () => {
    const base: RoleConfig = {
      werewolf: 3,
      seer: 1,
      hunter: 2,
      witch: 1,
      armor: 0,
      joker: 0,
      guard: 1,
      harlot: 1,
      jesus: 0,
    };
    // Only werewolf is sent; all other roles must be retained from the base.
    const normalized = normalizeRoleConfig({ werewolf: 1 }, base);
    expect(normalized.werewolf).toBe(1);
    expect(normalized.hunter).toBe(2);
    expect(normalized.guard).toBe(1);
    expect(normalized.harlot).toBe(1);
  });

  test('normalizePassiveRoleConfig preserves untouched passives from the base', () => {
    const normalized = normalizePassiveRoleConfig({ mayor: false }, { mayor: true });
    expect(normalized.mayor).toBe(false);
  });

  test('normalizeRoleConfig clamps invalid inputs to defaults', () => {
    const normalized = normalizeRoleConfig({
      werewolf: '3' as unknown as number,
      seer: -1,
      armor: 2.9,
      joker: '0' as unknown as number,
    });
    expect(normalized).toEqual({
      ...DEFAULT_ROLE_CONFIG,
      werewolf: 3,
      armor: 2,
      joker: 0,
    });
  });

  test('validateCounts enforces minimum players and role totals', () => {
    const tooFew = {
      players: makePlayers(4),
      minPlayers: 5,
      roleConfig: DEFAULT_ROLE_CONFIG,
    } as Room;
    expect(validateCounts(tooFew)).toMatchObject({
      error: 'server.errors.needPlayers',
      message: { key: 'server.errors.needPlayers', params: { count: 5 } },
    });

    const tooManyRoles = {
      players: makePlayers(5),
      minPlayers: 5,
      roleConfig: { ...DEFAULT_ROLE_CONFIG, werewolf: 3, seer: 2 },
    } as Room;
    expect(validateCounts(tooManyRoles)).toMatchObject({
      error: 'server.errors.roleCountExceedsPlayers',
      message: { key: 'server.errors.roleCountExceedsPlayers' },
    });

    const noWolves = {
      players: makePlayers(5),
      minPlayers: 5,
      roleConfig: { ...DEFAULT_ROLE_CONFIG, werewolf: 0 },
    } as Room;
    expect(validateCounts(noWolves)).toMatchObject({
      error: 'server.errors.needWerewolf',
      message: { key: 'server.errors.needWerewolf' },
    });
  });

  test('validateCounts allows each unique role only once', () => {
    const none = Object.fromEntries(Object.keys(DEFAULT_ROLE_CONFIG).map((role) => [role, 0]));
    for (const role of ['seer', 'witch', 'armor', 'guard', 'harlot', 'jesus'] as const) {
      const room = { players: makePlayers(6), minPlayers: 5 } as Room;
      room.roleConfig = { ...none, werewolf: 1, [role]: 1 } as unknown as RoleConfig;
      expect(validateCounts(room)).toEqual({ ok: true });
      room.roleConfig[role] = 2;
      expect(validateCounts(room)).toMatchObject({
        // The role id, so that every client can show the name in its own language.
        message: { key: 'server.errors.onlyOneRole', params: { role } },
      });
    }
  });

  test('validateCounts blocks start while players are disconnected', () => {
    const players = makePlayers(5);
    // mark one player as disconnected
    players.p1!.connected = false;
    const room = {
      players,
      minPlayers: 5,
      roleConfig: DEFAULT_ROLE_CONFIG,
    } as Room;
    expect(validateCounts(room)).toMatchObject({
      error: 'server.errors.playersDisconnected',
      message: { key: 'server.errors.playersDisconnected', params: { count: 1 } },
    });
  });

  test('validateCounts passes when all players are connected', () => {
    const room = {
      players: makePlayers(5),
      minPlayers: 5,
      roleConfig: {
        werewolf: 1,
        seer: 1,
        hunter: 1,
        witch: 0,
        armor: 0,
        joker: 0,
        guard: 0,
        harlot: 0,
        jesus: 0,
      },
    } as Room;
    expect(validateCounts(room)).toEqual({ ok: true });
  });

  test('assignRoles sets roles and teams', () => {
    const room = {
      players: makePlayers(3),
      roleConfig: { werewolf: 1, seer: 1, hunter: 0, witch: 0, armor: 0, joker: 0 } as RoleConfig,
    } as Room;
    assignRoles(room);
    const assigned = Object.values(room.players);
    expect(assigned[0].role).toBe('werewolf');
    expect(assigned[0].team).toBe(ROLE_INFO.werewolf.team);
    expect(assigned[1].role).toBe('seer');
    expect(assigned[1].team).toBe(ROLE_INFO.seer.team);
    expect(assigned[2].role).toBe('villager');
    expect(assigned[2].team).toBe(ROLE_INFO.villager.team);
    assigned.forEach((player) => {
      expect(player.ready).toBe(false);
      expect(player.seerResult).toBeNull();
    });
  });
});
