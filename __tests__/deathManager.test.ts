import { queueDeath, resolveDeaths, checkWinners } from '../server/src/managers/deathManager';
import type { Player, Role, Room, RoleConfig } from '../core/src/types';
import type { Mock } from 'vitest';

type IoStub = { sockets: Map<string, { emit: Mock }> };

const makeRoom = (): Room => ({
  code: 'ABCD',
  hostId: 'a',
  phase: 'night',
  phaseStep: 'wolves',
  dayCount: 1,
  players: {},
  minPlayers: 5,
  roleConfig: {
    werewolf: 1,
    seer: 0,
    hunter: 0,
    witch: 0,
    armor: 0,
    joker: 0,
    guard: 0,
    harlot: 0,
    jesus: 0,
  } as RoleConfig,
  passiveRoleConfig: { mayor: true },
  discussionTimerSeconds: 60,
  discussionEndsAt: null,
  mayorId: null,
  awaitingMayorSelection: null,
  mayorSelectionQueue: [],
  mayorSelectionTimer: null,
  lovers: null,
  witchState: { healAvailable: true, poisonAvailable: true },
  wolfVotes: {},
  wolfTarget: null,
  healedTarget: null,
  poisonTarget: null,
  seerActed: false,
  seerAwaitingDismiss: false,
  guardedTarget: null,
  lastGuardedTarget: null,
  guardActed: false,
  voteState: { votes: {}, revoteFromTie: null },
  pendingDeaths: [],
  logs: [],
  lastNightDeaths: [],
  lastDayDeaths: [],
  lastDayMessage: null,
  awaitingHunterShot: null,
  winner: null,
  nextNightStep: null,
  phaseTransition: null,
  transitionTimer: null,
  phaseTimer: null,
  hunterShotTimer: null,
  hunterShotEndsAt: null,
  hunterShotQueue: [],
  roleRevealEndsAt: null,
  loversAcknowledged: [],
  loversRevealEndsAt: null,
  harlotVisitedTarget: null,
  harlotActed: false,
  dayVoteResolved: false,
  createdAt: Date.now(),
  lastActivityAt: Date.now(),
});

const buildPlayer = (overrides: Partial<Player>): Player => ({
  id: 'p1',
  name: 'Player',
  role: 'villager',
  team: 'village',
  alive: true,
  connected: true,
  socketId: null,
  resumeToken: 'token',
  isHost: false,
  ready: false,
  seerResult: null,
  ...overrides,
});

describe('deathManager', () => {
  test('resolveDeaths applies lover chain deaths and night announcement', () => {
    const room = makeRoom();
    room.players = {
      a: buildPlayer({ id: 'a', name: 'A', role: 'villager', alive: true, connected: true }),
      b: buildPlayer({ id: 'b', name: 'B', role: 'villager', alive: true, connected: true }),
      wolf: buildPlayer({
        id: 'wolf',
        name: 'Wolf',
        role: 'werewolf',
        team: 'wolves',
        alive: true,
        connected: true,
      }),
    };
    room.lovers = { aId: 'a', bId: 'b' };
    const broadcastRoom = vi.fn();

    queueDeath(room, 'a', 'eaten by Werewolves');
    resolveDeaths(room, 'night', broadcastRoom);

    expect(room.players.a.alive).toBe(false);
    expect(room.players.b.alive).toBe(false);
    expect(room.lastNightDeaths).toHaveLength(2);
    expect(room.logs).toHaveLength(2);
    expect(room.logs[0].text).toContain('died');
    expect(broadcastRoom).toHaveBeenCalledTimes(1);
  });

  test('resolveDeaths queues hunter prompt and delays winner check', () => {
    const room = makeRoom();
    room.players = {
      hunter: buildPlayer({
        id: 'hunter',
        name: 'Hunter',
        role: 'hunter',
        alive: true,
        connected: true,
        socketId: 'socket-h',
      }),
      villager: buildPlayer({
        id: 'villager',
        name: 'Villager',
        role: 'villager',
        alive: true,
        connected: true,
      }),
    };
    const emit = vi.fn();
    const io: IoStub = { sockets: new Map([['socket-h', { emit }]]) };
    const broadcastRoom = vi.fn();

    queueDeath(room, 'hunter', 'executed by vote');
    resolveDeaths(room, 'day', broadcastRoom, io as unknown as never);

    expect(room.awaitingHunterShot).toBe('hunter');
    expect(room.hunterShotTimer).not.toBeNull(); // Timer should be set for auto-timeout
    expect(emit).toHaveBeenCalledWith('hunterPrompt', { roomCode: room.code });
    expect(room.winner).toBeNull();
    expect(room.logs[room.logs.length - 1]?.message).toEqual({ key: 'server.logs.hunterAwakens' });
  });

  test('checkWinners ends the game on wolf parity', () => {
    const room = makeRoom();
    room.players = {
      w1: buildPlayer({ id: 'w1', role: 'werewolf', team: 'wolves', alive: true }),
      w2: buildPlayer({ id: 'w2', role: 'werewolf', team: 'wolves', alive: true }),
      v1: buildPlayer({ id: 'v1', role: 'villager', team: 'village', alive: true }),
    };

    checkWinners(room);

    expect(room.winner).toEqual({ team: 'wolves', reason: 'Werewolves have the majority.' });
    expect(room.phase).toBe('ended');
    expect(room.phaseStep).toBeNull();
    expect(room.nextNightStep).toBeNull();
    expect(room.phaseTransition).toBeNull();
    expect(room.transitionTimer).toBeNull();
    expect(room.phaseTimer).toBeNull();
  });

  test('a living village Mayor prevents a Werewolf win at parity', () => {
    const room = makeRoom();
    room.mayorId = 'mayor';
    room.players = {
      wolf1: buildPlayer({ id: 'wolf1', role: 'werewolf', team: 'wolves' }),
      wolf2: buildPlayer({ id: 'wolf2', role: 'werewolf', team: 'wolves' }),
      mayor: buildPlayer({ id: 'mayor', role: 'villager', team: 'village' }),
      villager: buildPlayer({ id: 'villager', role: 'villager', team: 'village' }),
    };

    checkWinners(room);

    expect(room.winner).toBeNull();
  });

  test('a Werewolf Mayor does not prevent a Werewolf win at parity', () => {
    const room = makeRoom();
    room.mayorId = 'wolf1';
    room.players = {
      wolf1: buildPlayer({ id: 'wolf1', role: 'werewolf', team: 'wolves' }),
      wolf2: buildPlayer({ id: 'wolf2', role: 'werewolf', team: 'wolves' }),
      v1: buildPlayer({ id: 'v1', role: 'villager', team: 'village' }),
      v2: buildPlayer({ id: 'v2', role: 'villager', team: 'village' }),
    };

    checkWinners(room);

    expect(room.winner).toEqual({ team: 'wolves', reason: 'Werewolves reached parity.' });
    expect(room.phase).toBe('ended');
  });

  test('a Joker Mayor does not prevent a Werewolf win at parity', () => {
    const room = makeRoom();
    room.mayorId = 'joker';
    room.players = {
      wolf1: buildPlayer({ id: 'wolf1', role: 'werewolf', team: 'wolves' }),
      wolf2: buildPlayer({ id: 'wolf2', role: 'werewolf', team: 'wolves' }),
      joker: buildPlayer({ id: 'joker', role: 'joker', team: 'joker' }),
      villager: buildPlayer({ id: 'villager', role: 'villager', team: 'village' }),
    };

    checkWinners(room);

    expect(room.winner).toEqual({ team: 'wolves', reason: 'Werewolves reached parity.' });
    expect(room.phase).toBe('ended');
  });

  test('checkWinners: one Werewolf against one player', () => {
    const play = (opts: {
      mayor?: boolean;
      role?: Role;
      phase?: Room['phase'];
      voted?: boolean;
      beforeAttack?: boolean;
    }) => {
      const room = makeRoom();
      room.phase = opts.phase ?? 'night';
      // By night: after the Werewolves' attack unless noted.
      room.phaseStep = opts.beforeAttack ? 'wolves' : 'resolve';
      room.dayVoteResolved = opts.voted ?? false;
      room.mayorId = opts.mayor ? 'other' : null;
      const role = opts.role ?? 'villager';
      room.players = {
        wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves' }),
        other: buildPlayer({ id: 'other', role, team: role === 'joker' ? 'neutral' : 'village' }),
      };
      checkWinners(room);
      return room.winner;
    };

    // Without a Mayor or Hunter the Werewolf wins.
    expect(play({})).toEqual({ team: 'wolves', reason: 'Werewolves reached parity.' });
    // A Mayor wins the coming 1-1 day vote: during the night after the attack or by
    // day before the vote.
    expect(play({ mayor: true })?.team).toBe('village');
    expect(play({ mayor: true, phase: 'day' })?.reason).toBe(
      'The Mayor decides the last vote against the Werewolf.'
    );
    // After the day vote the night comes next: the Werewolf kills the Mayor.
    expect(play({ mayor: true, phase: 'day', voted: true })?.team).toBe('wolves');
    // During the night before the attack the Werewolf kills the Mayor first.
    expect(play({ mayor: true, beforeAttack: true })?.team).toBe('wolves');
    expect(play({ mayor: true, role: 'hunter', beforeAttack: true })?.team).toBe('draw');
    // A Joker Mayor does not count.
    expect(play({ mayor: true, role: 'joker' })?.team).toBe('wolves');
    // Against the Hunter both die: draw, by day and by night.
    expect(play({ role: 'hunter' })).toEqual({
      team: 'draw',
      reason: 'The Werewolf and the Hunter take each other down.',
    });
    expect(play({ role: 'hunter', phase: 'day', voted: true })?.team).toBe('draw');
    // A Hunter who is Mayor wins the coming vote first.
    expect(play({ role: 'hunter', mayor: true })?.team).toBe('village');
  });

  test('a Mayor killed at night still names a successor in one against one', () => {
    vi.useFakeTimers();
    const room = makeRoom();
    room.phase = 'night';
    room.phaseStep = 'resolve';
    room.mayorId = 'mayor';
    room.players = {
      wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves' }),
      v1: buildPlayer({ id: 'v1' }),
      mayor: buildPlayer({ id: 'mayor' }),
    };

    queueDeath(room, 'mayor', 'killed by werewolves');
    resolveDeaths(room, 'night', vi.fn());

    // A successor appointed before the day vote decides the game: not over yet.
    expect(room.winner).toBeNull();
    expect(room.awaitingMayorSelection).toBe('mayor');
    vi.useRealTimers();
  });

  test('checkWinners declares a draw when nobody is left', () => {
    const room = makeRoom();
    room.players = {
      hunter: buildPlayer({ id: 'hunter', role: 'hunter', team: 'village', alive: false }),
      wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves', alive: false }),
    };

    checkWinners(room);

    expect(room.winner).toEqual({ team: 'draw', reason: 'No players remain; the game is a draw.' });
    expect(room.phase).toBe('ended');
  });

  test('resolveDeaths: Hunter shoots the last Werewolf whose Lover is the last villager -> draw', () => {
    const room = makeRoom();
    room.phase = 'day';
    room.players = {
      hunter: buildPlayer({ id: 'hunter', role: 'hunter', team: 'village', alive: false }),
      wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves' }),
      v: buildPlayer({ id: 'v', role: 'villager', team: 'village' }),
    };
    room.lovers = { aId: 'wolf', bId: 'v' };
    room.pendingDeaths = [{ playerId: 'wolf', reason: 'shot by Hunter' }];

    resolveDeaths(room, 'day', vi.fn());

    expect(room.players.v.alive).toBe(false);
    expect(room.winner?.team).toBe('draw');
  });

  test('resolveDeaths: a Hunter dying with the last players is a draw, not a 60s prompt', () => {
    const room = makeRoom();
    room.phase = 'night';
    room.phaseStep = 'resolve';
    room.players = {
      wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves' }),
      hunter: buildPlayer({ id: 'hunter', role: 'hunter', team: 'village' }),
    };
    room.lovers = { aId: 'wolf', bId: 'hunter' };
    room.players.hunter.socketId = 'socket-h';
    room.pendingDeaths = [{ playerId: 'hunter', reason: 'poisoned by Witch' }];
    const emit = vi.fn();
    const io: IoStub = { sockets: new Map([['socket-h', { emit }]]) };

    resolveDeaths(room, 'night', vi.fn(), io as unknown as never);

    expect(room.players.wolf.alive).toBe(false);
    expect(room.winner?.team).toBe('draw');
    expect(room.awaitingHunterShot).toBeNull();
    expect(room.hunterShotTimer).toBeNull();
    // No Hunter prompt, wake-up log or timer was announced before the draw.
    expect(emit).not.toHaveBeenCalled();
    expect(room.logs.some((l) => l.message?.key === 'server.logs.hunterAwakens')).toBe(false);
  });

  test('checkWinners: mixed Lovers (Werewolf + Villager) win as the last two', () => {
    const room = makeRoom();
    room.players = {
      wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves' }),
      v: buildPlayer({ id: 'v', role: 'villager', team: 'village' }),
      dead: buildPlayer({ id: 'dead', role: 'villager', team: 'village', alive: false }),
    };
    room.lovers = { aId: 'wolf', bId: 'v' };

    checkWinners(room);

    expect(room.winner).toEqual({
      team: 'lovers',
      reason: 'The Lovers are the last ones standing.',
    });
  });

  test('checkWinners: same-team Lovers as the last two win with their team', () => {
    const room = makeRoom();
    room.players = {
      a: buildPlayer({ id: 'a', role: 'villager', team: 'village' }),
      b: buildPlayer({ id: 'b', role: 'seer', team: 'village' }),
    };
    room.lovers = { aId: 'a', bId: 'b' };

    checkWinners(room);

    expect(room.winner?.team).toBe('village');
  });

  test('checkWinners: a mixed couple wins as soon as it outnumbers everyone else', () => {
    const couple = () => ({
      loverWolf: buildPlayer({ id: 'loverWolf', role: 'werewolf', team: 'wolves' }),
      loverV: buildPlayer({ id: 'loverV', role: 'villager', team: 'village' }),
    });
    const play = (others: Room['players']) => {
      const room = makeRoom();
      room.players = { ...couple(), ...others };
      room.lovers = { aId: 'loverWolf', bId: 'loverV' };
      checkWinners(room);
      return room.winner;
    };

    // 2 against 1: a Villager or even a free Werewolf.
    expect(play({ v: buildPlayer({ id: 'v' }) })).toMatchObject({
      team: 'lovers',
      reason: 'The Lovers outnumber everyone else.',
    });
    expect(play({ w: buildPlayer({ id: 'w', role: 'werewolf', team: 'wolves' }) })?.team).toBe(
      'lovers'
    );
    // 2 against 2 Villagers: the village can still vote the Werewolf out.
    expect(play({ v1: buildPlayer({ id: 'v1' }), v2: buildPlayer({ id: 'v2' }) })).toBeNull();
    // The Werewolf Lover is not in the pack: 1 free Werewolf vs the couple + 1 is open.
    expect(
      play({
        w: buildPlayer({ id: 'w', role: 'werewolf', team: 'wolves' }),
        v: buildPlayer({ id: 'v' }),
      })
    ).toBeNull();
  });

  test('checkWinners: a Mayor in a mixed couple is counterplay against an equal pack', () => {
    const play = (mayorId: string | null) => {
      const room = makeRoom();
      room.witchState = { healAvailable: false, poisonAvailable: false };
      room.players = {
        loverWolf: buildPlayer({ id: 'loverWolf', role: 'werewolf', team: 'wolves' }),
        loverV: buildPlayer({ id: 'loverV' }),
        w1: buildPlayer({ id: 'w1', role: 'werewolf', team: 'wolves' }),
        w2: buildPlayer({ id: 'w2', role: 'werewolf', team: 'wolves' }),
      };
      room.lovers = { aId: 'loverWolf', bId: 'loverV' };
      room.mayorId = mayorId;
      checkWinners(room);
      return room.winner?.team ?? null;
    };

    // Couple against 2 free Werewolves: parity, the pack wins without counterplay.
    expect(play(null)).toBe('wolves');
    // The Mayor's vote can break the tie for the couple, also the Werewolf Lover's.
    expect(play('loverV')).toBeNull();
    expect(play('loverWolf')).toBeNull();
    // A Mayor from the pack is no counterplay.
    expect(play('w1')).toBe('wolves');
  });

  test('checkWinners: a surviving mixed couple without a Werewolf wins together with the village', () => {
    const room = makeRoom();
    room.players = {
      joker: buildPlayer({ id: 'joker', role: 'joker', team: 'neutral' }),
      loverV: buildPlayer({ id: 'loverV' }),
      v1: buildPlayer({ id: 'v1' }),
      v2: buildPlayer({ id: 'v2' }),
    };
    room.lovers = { aId: 'joker', bId: 'loverV' };

    checkWinners(room);

    expect(room.winner).toMatchObject({ team: 'village', coWinner: 'lovers' });
  });

  test('checkWinners: a same-team couple simply wins with its team', () => {
    const room = makeRoom();
    room.players = {
      a: buildPlayer({ id: 'a' }),
      b: buildPlayer({ id: 'b' }),
      c: buildPlayer({ id: 'c' }),
    };
    room.lovers = { aId: 'a', bId: 'b' };

    checkWinners(room);

    expect(room.winner?.team).toBe('village');
    expect(room.winner?.coWinner).toBeUndefined();
  });

  test('checkWinners: 1 Werewolf vs a Witch with both potions before a night -> village', () => {
    const room = makeRoom();
    // By day after the vote: the night comes next.
    room.phase = 'day';
    room.dayVoteResolved = true;
    room.players = {
      wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves' }),
      witch: buildPlayer({ id: 'witch', role: 'witch', team: 'village' }),
    };
    room.witchState = { healAvailable: true, poisonAvailable: true };

    checkWinners(room);

    expect(room.winner).toEqual({
      team: 'village',
      reason: 'The Witch saves herself and poisons the last Werewolf.',
    });
  });

  test('checkWinners: 1 Werewolf vs a Witch keeps playing while the poison can matter', () => {
    const room = makeRoom();
    room.players = {
      wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves' }),
      witch: buildPlayer({ id: 'witch', role: 'witch', team: 'village' }),
    };
    // Night (a day vote comes next) with both potions: not forced yet.
    room.phase = 'night';
    room.witchState = { healAvailable: true, poisonAvailable: true };
    checkWinners(room);
    expect(room.winner).toBeNull();

    // Poison only: the Witch can still take the Werewolf with her.
    room.phase = 'day';
    room.witchState = { healAvailable: false, poisonAvailable: true };
    checkWinners(room);
    expect(room.winner).toBeNull();

    // Heal only: the Werewolf wins.
    room.witchState = { healAvailable: true, poisonAvailable: false };
    checkWinners(room);
    expect(room.winner).toEqual({ team: 'wolves', reason: 'Werewolves reached parity.' });
  });

  test('checkWinners keeps the game running (no village win) when a witch with both potions faces parity', () => {
    const room = makeRoom();
    room.players = {
      wolf1: buildPlayer({ id: 'wolf1', role: 'werewolf', team: 'wolves', alive: true }),
      wolf2: buildPlayer({ id: 'wolf2', role: 'werewolf', team: 'wolves', alive: true }),
      witch: buildPlayer({ id: 'witch', role: 'witch', team: 'village', alive: true }),
      villager: buildPlayer({ id: 'villager', role: 'villager', team: 'village', alive: true }),
    };
    room.witchState = { healAvailable: true, poisonAvailable: true };

    checkWinners(room);

    expect(room.winner).toBeNull();
    expect(room.phase).toBe('night');
  });

  // Invariant over every alive composition: a declared winner must match the
  // board. Village never wins with a living Werewolf; Werewolves never win
  // while outnumbered.
  test('checkWinners never awards the wrong team for any role combination', () => {
    const roles = [
      'werewolf',
      'villager',
      'seer',
      'witch',
      'hunter',
      'guard',
      'harlot',
      'joker',
    ] as const;
    for (let wolves = 0; wolves <= 3; wolves += 1) {
      for (let mask = 0; mask < 1 << (roles.length - 1); mask += 1) {
        for (const potions of [true, false]) {
          for (const mayor of ['none', 'wolf', 'village'] as const) {
            const room = makeRoom();
            room.witchState = { healAvailable: potions, poisonAvailable: potions };
            const players: Room['players'] = {};
            for (let w = 0; w < wolves; w += 1) {
              players[`w${w}`] = buildPlayer({ id: `w${w}`, role: 'werewolf', team: 'wolves' });
            }
            roles.slice(1).forEach((role, idx) => {
              if (mask & (1 << idx)) {
                const team = role === 'joker' ? 'neutral' : 'village';
                players[role] = buildPlayer({ id: role, role, team });
              }
            });
            room.players = players;
            if (mayor === 'wolf' && players.w0) room.mayorId = 'w0';
            if (mayor === 'village' && players.villager) room.mayorId = 'villager';
            const alive = Object.values(players);
            const others = alive.length - wolves;

            checkWinners(room);

            if (!alive.length) continue;
            // Village with a Werewolf alive only via the 1-1 Mayor rule (phase night:
            // a day vote comes next).
            const mayorSave = wolves === 1 && others === 1 && room.mayorId === 'villager';
            if (room.winner?.team === 'village') expect(wolves === 0 || mayorSave).toBe(true);
            if (room.winner?.team === 'wolves') expect(wolves).toBeGreaterThanOrEqual(others);
            if (wolves === 0) expect(room.winner?.team).toBe('village');
            if (wolves > others) expect(room.winner?.team).toBe('wolves');
            if (wolves > 0 && wolves < others) expect(room.winner).toBeNull();
          }
        }
      }
    }
  });

  // The result with a dead Jesus on his way back, compared with the same line-up
  // without him or with him alive.
  test('checkWinners treats a returning Jesus consistently for any role combination', () => {
    const roles = ['villager', 'witch', 'hunter', 'harlot', 'joker'] as const;
    const decide = (
      phase: 'night' | 'day',
      base: Room['players'],
      potions: boolean,
      mayorId: string | null,
      jesus: 'none' | 'alive' | number
    ) => {
      const room = makeRoom();
      room.phase = phase;
      room.phaseStep = phase === 'night' ? 'resolve' : null;
      room.dayVoteResolved = phase === 'day';
      room.dayCount = 2;
      room.witchState = { healAvailable: potions, poisonAvailable: potions };
      room.mayorId = mayorId;
      room.players = Object.fromEntries(Object.entries(base).map(([id, p]) => [id, { ...p }]));
      if (jesus !== 'none') {
        const alive = jesus === 'alive';
        room.players.j = buildPlayer({ id: 'j', role: 'jesus', team: 'village', alive });
        room.jesusReturnDay = alive ? null : (jesus as number);
      }
      checkWinners(room);
      return room.winner?.team ?? null;
    };
    for (let wolves = 0; wolves <= 3; wolves += 1) {
      for (let mask = 0; mask < 1 << roles.length; mask += 1) {
        const base: Room['players'] = {};
        for (let w = 0; w < wolves; w += 1) {
          base[`w${w}`] = buildPlayer({ id: `w${w}`, role: 'werewolf', team: 'wolves' });
        }
        roles.forEach((role, idx) => {
          const team = role === 'joker' ? 'neutral' : 'village';
          if (mask & (1 << idx)) base[role] = buildPlayer({ id: role, role, team });
        });
        const parity = wolves > 0 && Object.keys(base).length === 2 * wolves;
        for (const potions of [true, false]) {
          for (const mayorId of [null, 'villager']) {
            const result = (phase: 'night' | 'day', jesus: 'none' | 'alive' | number) =>
              decide(phase, base, potions, mayorId, jesus);

            // This morning (night after the attack): as if he were alive already.
            expect(result('night', 3)).toBe(result('night', 'alive'));
            // Later: as if he were not there.
            expect(result('night', 4)).toBe(result('night', 'none'));
            expect(result('day', 4)).toBe(result('day', 'none'));
            // Next morning: only a parity stays open, unless the village already won it.
            const without = result('day', 'none');
            expect(result('day', 3)).toBe(parity && without !== 'village' ? null : without);
          }
        }
      }
    }
  });

  // Same invariant with every possible Lovers pair and both phases. The only
  // village win with a Werewolf alive is the Witch (both potions) against one
  // Werewolf before a night; a Werewolf in a mixed couple is not in the pack.
  // A mixed couple wins as soon as it outnumbers the rest (2 against 1), and a
  // surviving couple without a Werewolf shares the village's win.
  test('checkWinners stays consistent with Lovers in every combination', () => {
    const roles = ['villager', 'seer', 'witch', 'hunter', 'harlot', 'joker'] as const;
    for (let wolves = 0; wolves <= 2; wolves += 1) {
      for (let mask = 0; mask < 1 << roles.length; mask += 1) {
        const players: Room['players'] = {};
        for (let w = 0; w < wolves; w += 1) {
          players[`w${w}`] = buildPlayer({ id: `w${w}`, role: 'werewolf', team: 'wolves' });
        }
        roles.forEach((role, idx) => {
          if (mask & (1 << idx)) {
            const team = role === 'joker' ? 'neutral' : 'village';
            players[role] = buildPlayer({ id: role, role, team });
          }
        });
        const ids = Object.keys(players);
        const pairs: (Room['lovers'] | null)[] = [null];
        ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => pairs.push({ aId: a, bId: b })));
        for (const lovers of pairs) {
          for (const potions of [true, false]) {
            for (const phase of ['night', 'day'] as const) {
              const room = makeRoom();
              room.phase = phase;
              room.witchState = { healAvailable: potions, poisonAvailable: potions };
              room.players = Object.fromEntries(
                Object.entries(players).map(([id, p]) => [id, { ...p }])
              );
              room.lovers = lovers;
              const alive = Object.values(room.players);
              if (!alive.length) continue;
              const a = lovers ? room.players[lovers.aId] : undefined;
              const b = lovers ? room.players[lovers.bId] : undefined;
              const mixed = !!a && !!b && a.team !== b.team;
              const pack = alive.filter(
                (p) => p.role === 'werewolf' && !(mixed && (p === a || p === b))
              ).length;
              const others = alive.length - pack;
              const witchSave =
                pack === 1 && others === 1 && potions && phase === 'day' && !!room.players.witch;

              checkWinners(room);
              const team = room.winner?.team ?? null;

              if (mixed && alive.length <= 3) {
                expect(team).toBe('lovers');
                continue;
              }
              expect(team).not.toBe('lovers');
              expect(room.winner?.coWinner === 'lovers').toBe(
                team === 'village' && wolves === 0 && mixed
              );
              if (team === 'village') expect(wolves === 0 || witchSave).toBe(true);
              if (team === 'wolves') expect(pack).toBeGreaterThanOrEqual(others);
              if (wolves === 0) expect(team).toBe('village');
              if (pack > others) expect(team).toBe('wolves');
              if (wolves > 0 && pack < others) expect(team).toBeNull();
            }
          }
        }
      }
    }
  });
});
