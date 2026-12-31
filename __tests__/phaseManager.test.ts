import {
  startNight,
  scheduleNightStep,
  schedulePhaseTransition,
  advanceFromReveal,
  tryFinishLoversReveal,
  startRoleRevealTimer,
  tryFinishRoleReveal,
} from '../server/src/managers/phaseManager';
import { tryFinalizeWolfVote } from '../server/src/managers/nightManager';
import { NIGHT_DELAY_MS } from '../server/src/config/constants';
import type { Player, Room, RoleConfig } from '../core/src/types';

const NIGHT_AND_TIMEOUT_MS = 60_000;

const makeRoom = (): Room => ({
  code: 'ABCD',
  hostId: 'w1',
  players: {},
  phase: 'lobby',
  phaseStep: null,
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
  wolfVotes: { stale: 'x' },
  wolfTarget: 'old',
  healedTarget: null,
  poisonTarget: null,
  seerActed: true,
  seerAwaitingDismiss: false,
  pendingDeaths: [],
  lastNightDeaths: [],
  lastDayDeaths: [],
  lastDayMessage: null,
  voteState: { votes: { a: 'b' }, revoteFromTie: ['b'] },
  awaitingHunterShot: 'p1',
  dayCount: 0,
  logs: [],
  winner: null,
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
  guardedTarget: null,
  lastGuardedTarget: null,
  guardActed: false,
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

describe('phaseManager', () => {
  test('startNight resets night state and wolf votes', () => {
    const room = makeRoom();
    room.players = {
      w1: buildPlayer({ id: 'w1', role: 'werewolf', team: 'wolves', alive: true }),
      w2: buildPlayer({ id: 'w2', role: 'werewolf', team: 'wolves', alive: false }),
      v1: buildPlayer({ id: 'v1', role: 'villager', team: 'village', alive: true }),
    };

    startNight(room);

    expect(room.phase).toBe('night');
    expect(room.phaseStep).toBe('wolves');
    expect(room.wolfVotes).toEqual({});
    expect(room.wolfTarget).toBeNull();
    expect(room.seerActed).toBe(false);
    expect(room.pendingDeaths).toEqual([]);
    expect(room.lastNightDeaths).toEqual([]);
    expect(room.voteState).toEqual({ votes: {}, revoteFromTie: null });
    expect(room.awaitingHunterShot).toBeNull();
  });

  test("startNight remembers the Harlot's host, not a night at home", () => {
    const room = makeRoom();
    room.players = {
      h: buildPlayer({ id: 'h', role: 'harlot' }),
      v1: buildPlayer({ id: 'v1' }),
    };
    room.harlotVisitedTarget = 'v1';
    startNight(room);
    expect(room.lastHarlotVisitedTarget).toBe('v1');
    expect(room.harlotVisitedTarget).toBeNull();

    room.harlotVisitedTarget = 'h';
    startNight(room);
    expect(room.lastHarlotVisitedTarget).toBeNull();
  });

  test('scheduleNightStep transitions after the night delay', () => {
    vi.useFakeTimers();
    const room = makeRoom();
    room.phase = 'night';
    room.phaseStep = 'wolves';
    room.seerActed = false;
    room.players = {
      s1: buildPlayer({ id: 's1', role: 'seer', alive: true }),
    };
    const broadcastRoom = vi.fn();

    scheduleNightStep(room, 'seer', broadcastRoom, undefined as never);

    expect(room.phaseStep).toBe('transition');
    expect(room.nextNightStep).toBe('seer');
    expect(broadcastRoom).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3000);

    expect(room.phaseStep).toBe('seer');
    expect(room.nextNightStep).toBeNull();
    expect(broadcastRoom).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  test('runs the next available night role after one pause when the Seer leaves during it', () => {
    vi.useFakeTimers();
    try {
      const room = makeRoom();
      room.players = {
        wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves' }),
        seer: buildPlayer({ id: 'seer', role: 'seer' }),
        witch: buildPlayer({ id: 'witch', role: 'witch' }),
      };
      startNight(room);
      room.wolfVotes.wolf = 'witch';
      const steps: Room['phaseStep'][] = [];
      tryFinalizeWolfVote(room, (state) => steps.push(state.phaseStep), undefined as never);
      expect(room.nextNightStep).toBe('seer');

      vi.advanceTimersByTime(NIGHT_DELAY_MS - 1);
      delete room.players.seer;
      expect(steps).toEqual(['transition']);
      vi.advanceTimersByTime(1);

      expect(steps).toEqual(['transition', 'witch']);
      expect(room.nextNightStep).toBeNull();
      expect(room.transitionTimer).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  test('applies the locked wolf attack when the last scheduled role leaves during the pause', () => {
    vi.useFakeTimers();
    try {
      const room = makeRoom();
      room.players = {
        wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves' }),
        seer: buildPlayer({ id: 'seer', role: 'seer' }),
        target: buildPlayer({ id: 'target' }),
        other: buildPlayer({ id: 'other' }),
      };
      startNight(room);
      room.wolfVotes.wolf = 'target';
      const phases: Room['phase'][] = [];
      tryFinalizeWolfVote(room, (state) => phases.push(state.phase), undefined as never);
      delete room.players.seer;
      vi.advanceTimersByTime(NIGHT_DELAY_MS);

      expect(room.players.target.alive).toBe(false);
      expect(room.winner?.team).toBe('wolves');
      expect(phases).toEqual(['night', 'ended']);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('scheduleNightStep skips seer when none are alive', () => {
    vi.useFakeTimers();
    const room = makeRoom();
    room.phase = 'night';
    room.phaseStep = 'wolves';
    room.seerActed = false;
    room.players = {
      w1: buildPlayer({ id: 'w1', role: 'witch', alive: true }),
    };
    const broadcastRoom = vi.fn();

    scheduleNightStep(room, 'seer', broadcastRoom, undefined as never);

    expect(room.phaseStep).toBe('transition');
    expect(room.nextNightStep).toBe('witch');
    expect(broadcastRoom).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3000);

    expect(room.phaseStep).toBe('witch');
    expect(room.nextNightStep).toBeNull();
    expect(broadcastRoom).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  test('schedulePhaseTransition moves night to day after delay', () => {
    vi.useFakeTimers();
    const room = makeRoom();
    room.phase = 'night';
    room.phaseStep = 'wolves';
    const broadcastRoom = vi.fn();

    schedulePhaseTransition(room, 'nightToDay', broadcastRoom);

    expect(room.phaseTransition).toBe('nightToDay');
    expect(room.phaseStep).toBe('transition');
    expect(broadcastRoom).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3000);

    expect(room.phaseTransition).toBeNull();
    expect(room.phase).toBe('day');
    expect(room.dayCount).toBe(1);
    expect(room.voteState).toEqual({ votes: {}, revoteFromTie: null });
    expect(room.logs[room.logs.length - 1].text).toBe('Day 1 has begun.');
    expect(broadcastRoom).toHaveBeenCalledTimes(2);
  });

  test('advanceFromReveal skips mayor when disabled and armor is alive', () => {
    const room = makeRoom();
    room.passiveRoleConfig.mayor = false;
    room.roleConfig.armor = 1;
    room.players = {
      armor: buildPlayer({ id: 'armor', role: 'armor', alive: true }),
      villager: buildPlayer({ id: 'villager', role: 'villager', alive: true }),
    };
    const broadcastRoom = vi.fn();

    advanceFromReveal(room, broadcastRoom);

    expect(room.phase).toBe('armor');
    expect(room.phaseStep).toBeNull();
    expect(broadcastRoom).toHaveBeenCalledTimes(1);
  });

  test('advanceFromReveal skips mayor when disabled and no armor is alive', () => {
    const room = makeRoom();
    room.passiveRoleConfig.mayor = false;
    room.roleConfig.armor = 0;
    room.players = {
      wolf: buildPlayer({ id: 'wolf', role: 'werewolf', team: 'wolves', alive: true }),
      villager: buildPlayer({ id: 'villager', role: 'villager', alive: true }),
      villager2: buildPlayer({ id: 'villager2', role: 'villager', alive: true }),
    };
    const broadcastRoom = vi.fn();

    advanceFromReveal(room, broadcastRoom);

    expect(room.phase).toBe('night');
    expect(room.phaseStep).toBe('wolves');
    expect(broadcastRoom).toHaveBeenCalledTimes(1);
  });

  describe('Lovers popup after Amor (postArmor)', () => {
    const withLovers = () => {
      const room = makeRoom();
      room.phase = 'armor';
      room.players = {
        a: buildPlayer({ id: 'a', connected: true }),
        b: buildPlayer({ id: 'b', connected: true }),
        c: buildPlayer({ id: 'c', connected: true }),
        off: buildPlayer({ id: 'off', role: 'werewolf', team: 'wolves', connected: false }),
      };
      room.lovers = { aId: 'a', bId: 'b' };
      return room;
    };

    test('waits up to 30 seconds, then starts the first night', () => {
      vi.useFakeTimers();
      const room = withLovers();
      const broadcastRoom = vi.fn();

      schedulePhaseTransition(room, 'postArmor', broadcastRoom);
      expect(room.loversRevealEndsAt).not.toBeNull();

      vi.advanceTimersByTime(29_000);
      expect(room.phase).toBe('armor');
      vi.advanceTimersByTime(1_000);
      expect(room.phase).toBe('night');
      expect(room.loversRevealEndsAt).toBeNull();
      vi.useRealTimers();
    });

    test('starts the night early once every connected player confirmed', () => {
      vi.useFakeTimers();
      const room = withLovers();
      const broadcastRoom = vi.fn();
      schedulePhaseTransition(room, 'postArmor', broadcastRoom);

      room.loversAcknowledged = ['a', 'b'];
      expect(tryFinishLoversReveal(room, broadcastRoom)).toBe(false);
      expect(room.phaseTransition).toBe('postArmor');

      // The disconnected player does not block. Once the popup ran for the
      // usual postArmor pause (narrator instruction), the night starts at once.
      room.loversAcknowledged.push('c');
      vi.advanceTimersByTime(10_000);
      expect(tryFinishLoversReveal(room, broadcastRoom)).toBe(true);
      expect(room.phase).toBe('night');
      expect(room.phaseTransition).toBeNull();

      // The pending 30s timeout must not start a second night.
      vi.advanceTimersByTime(NIGHT_AND_TIMEOUT_MS);
      expect(room.phaseStep).toBe('wolves');
      vi.useRealTimers();
    });

    test('early confirmations still wait for the narrator pause before the night', () => {
      vi.useFakeTimers();
      const room = withLovers();
      const broadcastRoom = vi.fn();
      schedulePhaseTransition(room, 'postArmor', broadcastRoom);

      room.loversAcknowledged = ['a', 'b', 'c'];
      vi.advanceTimersByTime(2_000);
      expect(tryFinishLoversReveal(room, broadcastRoom)).toBe(false);
      expect(room.phase).toBe('armor');

      vi.advanceTimersByTime(7_999);
      expect(room.phase).toBe('armor');
      vi.advanceTimersByTime(1);
      expect(room.phase).toBe('night');
      expect(room.phaseTransition).toBeNull();

      // The original 30s timeout must not start a second night.
      vi.advanceTimersByTime(NIGHT_AND_TIMEOUT_MS);
      expect(room.phaseStep).toBe('wolves');
      vi.useRealTimers();
    });

    test('a player who returns unconfirmed during the pause keeps the popup open', () => {
      vi.useFakeTimers();
      const room = withLovers();
      const broadcastRoom = vi.fn();
      schedulePhaseTransition(room, 'postArmor', broadcastRoom);

      // Everyone connected confirmed while 'off' was away...
      room.loversAcknowledged = ['a', 'b', 'c'];
      vi.advanceTimersByTime(2_000);
      expect(tryFinishLoversReveal(room, broadcastRoom)).toBe(false);
      // ...then 'off' comes back without having confirmed.
      room.players.off.connected = true;

      vi.advanceTimersByTime(8_000);
      expect(room.phase).toBe('armor');
      expect(room.phaseTransition).toBe('postArmor');

      // The original 30s deadline still ends the popup.
      vi.advanceTimersByTime(20_000);
      expect(room.phase).toBe('night');
      vi.useRealTimers();
    });

    test('without Lovers (Amor skipped) nothing waits for confirmations', () => {
      const room = withLovers();
      room.lovers = null;
      schedulePhaseTransition(room, 'postArmor', vi.fn());
      expect(room.loversRevealEndsAt).toBeNull();
      expect(tryFinishLoversReveal(room, vi.fn())).toBe(false);
      clearTimeout(room.phaseTimer ?? undefined);
    });
  });

  describe('role popup at game start', () => {
    const revealRoom = () => {
      const room = makeRoom();
      room.phase = 'roleReveal';
      room.passiveRoleConfig = { mayor: true };
      room.players = {
        a: buildPlayer({ id: 'a', connected: true, ready: false }),
        b: buildPlayer({ id: 'b', connected: true, ready: false }),
        off: buildPlayer({ id: 'off', connected: false, ready: false }),
      };
      return room;
    };

    test('continues once every connected player confirmed', () => {
      vi.useFakeTimers();
      const room = revealRoom();
      startRoleRevealTimer(room, vi.fn());
      expect(room.roleRevealEndsAt).not.toBeNull();

      room.players.a.ready = true;
      expect(tryFinishRoleReveal(room, vi.fn())).toBe(false);
      room.players.b.ready = true;
      expect(tryFinishRoleReveal(room, vi.fn())).toBe(true);
      expect(room.phaseTransition).toBe('postReveal');
      expect(room.roleRevealEndsAt).toBeNull();

      // The 30s timeout was cleared and cannot schedule a second transition.
      vi.advanceTimersByTime(30_000);
      expect(room.phase).toBe('mayor');
      vi.useRealTimers();
    });

    test('continues after 30 seconds even if someone never confirmed', () => {
      vi.useFakeTimers();
      const room = revealRoom();
      startRoleRevealTimer(room, vi.fn());
      vi.advanceTimersByTime(29_000);
      expect(room.phaseTransition).toBeNull();
      vi.advanceTimersByTime(1_000);
      expect(room.phaseTransition).toBe('postReveal');
      vi.advanceTimersByTime(10_000);
      expect(room.phase).toBe('mayor');
      vi.useRealTimers();
    });
  });
});
