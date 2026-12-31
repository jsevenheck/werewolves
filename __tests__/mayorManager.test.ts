import { startNextMayorSelection, tryResolveMayorVote } from '../server/src/managers/mayorManager';
import { createVoteState } from '../server/src/utils/helpers';
import { schedulePhaseTransition } from '../server/src/managers/phaseManager';
import { MAYOR_SELECTION_TIMEOUT_MS } from '../server/src/config/constants';
import type { Room } from '../core/src/types';
import type { MockedFunction } from 'vitest';

vi.mock('../server/src/managers/phaseManager', () => ({
  schedulePhaseTransition: vi.fn(),
}));

describe('mayorManager', () => {
  const mockSchedulePhaseTransition = schedulePhaseTransition as MockedFunction<
    typeof schedulePhaseTransition
  >;

  describe('startNextMayorSelection', () => {
    test('returns false when no selection is queued', () => {
      const room = {
        mayorId: 'p1',
        awaitingMayorSelection: null,
        mayorSelectionQueue: [],
        mayorSelectionTimer: null,
        players: {
          p1: { id: 'p1', name: 'Player 1', alive: true, socketId: 'socket1' },
          p2: { id: 'p2', name: 'Player 2', alive: true, socketId: 'socket2' },
        },
      } as unknown as Room;
      const broadcastRoom = vi.fn();

      const result = startNextMayorSelection(room, broadcastRoom);

      expect(result).toBe(false);
      expect(broadcastRoom).not.toHaveBeenCalled();
    });

    test('returns false when already awaiting mayor selection', () => {
      const room = {
        mayorId: 'p1',
        awaitingMayorSelection: 'p1',
        mayorSelectionQueue: ['p2'],
        mayorSelectionTimer: null,
        players: {
          p1: { id: 'p1', name: 'Player 1', alive: false, socketId: 'socket1' },
          p2: { id: 'p2', name: 'Player 2', alive: false, socketId: 'socket2' },
        },
      } as unknown as Room;
      const broadcastRoom = vi.fn();

      const result = startNextMayorSelection(room, broadcastRoom);

      expect(result).toBe(false);
    });

    test('starts mayor selection for dying mayor in queue', () => {
      const room = {
        mayorId: 'p1',
        awaitingMayorSelection: null,
        mayorSelectionQueue: ['p1'],
        mayorSelectionTimer: null,
        players: {
          p1: { id: 'p1', name: 'Player 1', alive: false, socketId: 'socket1' },
          p2: { id: 'p2', name: 'Player 2', alive: true, socketId: 'socket2' },
          // A living Werewolf outnumbered by the village: the game is still open.
          w: { id: 'w', name: 'Wolf', role: 'werewolf', team: 'wolves', alive: true },
          v: { id: 'v', name: 'Villager', alive: true },
        },
        logs: [],
      } as unknown as Room;
      const broadcastRoom = vi.fn();
      const io = {
        sockets: new Map([['socket1', { emit: vi.fn() }]]),
      };

      const result = startNextMayorSelection(room, broadcastRoom, io as any);

      expect(result).toBe(true);
      expect(room.awaitingMayorSelection).toBe('p1');
    });

    test('skips alive players in queue', () => {
      const room = {
        mayorId: 'p1',
        awaitingMayorSelection: null,
        mayorSelectionQueue: ['p2', 'p3'],
        mayorSelectionTimer: null,
        players: {
          p1: { id: 'p1', name: 'Player 1', alive: false, socketId: 'socket1' },
          p2: { id: 'p2', name: 'Player 2', alive: true, socketId: 'socket2' },
          p3: { id: 'p3', name: 'Player 3', alive: false, socketId: 'socket3' },
          w: { id: 'w', name: 'Wolf', role: 'werewolf', team: 'wolves', alive: true },
          v: { id: 'v', name: 'Villager', alive: true },
        },
        logs: [],
      } as unknown as Room;
      const broadcastRoom = vi.fn();
      const io = {
        sockets: new Map([['socket3', { emit: vi.fn() }]]),
      };

      const result = startNextMayorSelection(room, broadcastRoom, io as any);

      expect(result).toBe(true);
      expect(room.awaitingMayorSelection).toBe('p3');
      expect(room.mayorSelectionQueue).toEqual([]);
    });

    test('decides the game instead of a succession when all Werewolves are dead', () => {
      const room = {
        mayorId: 'p1',
        awaitingMayorSelection: null,
        mayorSelectionQueue: ['p1'],
        mayorSelectionTimer: null,
        players: {
          p1: { id: 'p1', role: 'werewolf', team: 'wolves', alive: false },
          p2: { id: 'p2', role: 'villager', team: 'village', alive: true },
          p3: { id: 'p3', role: 'villager', team: 'village', alive: true },
        },
        lovers: null,
        logs: [],
      } as unknown as Room;
      const broadcastRoom = vi.fn();

      const result = startNextMayorSelection(room, broadcastRoom);

      expect(result).toBe(false);
      expect(room.winner?.team).toBe('village');
      expect(room.awaitingMayorSelection).toBeNull();
      expect(room.mayorSelectionTimer).toBeNull();
    });

    test('still asks for a successor at Werewolf parity, where the new Mayor matters', () => {
      const room = {
        mayorId: 'p1',
        awaitingMayorSelection: null,
        mayorSelectionQueue: ['p1'],
        mayorSelectionTimer: null,
        players: {
          p1: { id: 'p1', role: 'villager', team: 'village', alive: false },
          w1: { id: 'w1', role: 'werewolf', team: 'wolves', alive: true },
          w2: { id: 'w2', role: 'werewolf', team: 'wolves', alive: true },
          v1: { id: 'v1', role: 'villager', team: 'village', alive: true },
          v2: { id: 'v2', role: 'villager', team: 'village', alive: true },
        },
        lovers: null,
        witchState: { healAvailable: false, poisonAvailable: false },
        logs: [],
      } as unknown as Room;
      const broadcastRoom = vi.fn();

      const result = startNextMayorSelection(room, broadcastRoom);

      expect(result).toBe(true);
      expect(room.winner ?? null).toBeNull();
      expect(room.awaitingMayorSelection).toBe('p1');
      expect(room.mayorSelectionEndsAt).toBeGreaterThan(Date.now());
      if (room.mayorSelectionTimer) clearTimeout(room.mayorSelectionTimer);
    });

    test('clears the deadline when daytime succession times out and voting is resolved', () => {
      vi.useFakeTimers();
      const random = vi.spyOn(Math, 'random').mockReturnValue(0);
      try {
        const room = {
          phase: 'day',
          dayVoteResolved: false,
          mayorId: 'old',
          awaitingMayorSelection: null,
          mayorSelectionQueue: ['old'],
          mayorSelectionTimer: null,
          players: {
            old: { id: 'old', role: 'villager', team: 'village', alive: false },
            v1: { id: 'v1', name: 'Villager', role: 'villager', team: 'village', alive: true },
            v2: { id: 'v2', role: 'villager', team: 'village', alive: true },
            w: { id: 'w', role: 'werewolf', team: 'wolves', alive: true },
          },
          logs: [],
        } as unknown as Room;
        const broadcastRoom = vi.fn();
        expect(startNextMayorSelection(room, broadcastRoom)).toBe(true);
        expect(room.mayorSelectionEndsAt).toBe(Date.now() + MAYOR_SELECTION_TIMEOUT_MS);

        vi.advanceTimersByTime(MAYOR_SELECTION_TIMEOUT_MS - 1);
        expect(room.mayorId).toBe('old');
        expect(room.dayVoteResolved).toBe(false);
        vi.advanceTimersByTime(1);

        expect(room.mayorId).toBe('v1');
        expect(room.awaitingMayorSelection).toBeNull();
        expect(room.mayorSelectionTimer).toBeNull();
        expect(room.mayorSelectionEndsAt).toBeNull();
        expect(room.dayVoteResolved).toBe(true);
        expect(broadcastRoom).toHaveBeenCalledTimes(2);
      } finally {
        random.mockRestore();
        vi.useRealTimers();
      }
    });

    test('handles undefined mayorSelectionQueue gracefully', () => {
      const room = {
        mayorId: 'p1',
        awaitingMayorSelection: null,
        mayorSelectionQueue: undefined,
        mayorSelectionTimer: null,
        players: {},
      } as unknown as Room;
      const broadcastRoom = vi.fn();

      const result = startNextMayorSelection(room, broadcastRoom);

      expect(result).toBe(false);
    });
  });

  describe('tryResolveMayorVote', () => {
    beforeEach(() => {
      mockSchedulePhaseTransition.mockClear();
    });

    test('elects a mayor when a majority is reached', () => {
      const room = {
        phase: 'mayor',
        mayorId: null,
        voteState: createVoteState(),
        players: {
          p1: { id: 'p1', name: 'Player 1', alive: true, connected: true },
          p2: { id: 'p2', name: 'Player 2', alive: true, connected: true },
          p3: { id: 'p3', name: 'Player 3', alive: true, connected: true },
        },
        logs: [],
      } as unknown as Room;
      room.voteState.votes = { p1: 'p2', p2: 'p2', p3: 'p1' };
      const broadcastRoom = vi.fn();

      const resolved = tryResolveMayorVote(room, broadcastRoom);

      expect(resolved).toBe(true);
      expect(room.mayorId).toBe('p2');
      expect(mockSchedulePhaseTransition).toHaveBeenCalledWith(room, 'postMayor', broadcastRoom);
    });

    test('starts a revote when the mayor vote is tied', () => {
      const room = {
        phase: 'mayor',
        mayorId: null,
        voteState: createVoteState(),
        players: {
          p1: { id: 'p1', name: 'Player 1', alive: true, connected: true },
          p2: { id: 'p2', name: 'Player 2', alive: true, connected: true },
          p3: { id: 'p3', name: 'Player 3', alive: true, connected: true },
          p4: { id: 'p4', name: 'Player 4', alive: true, connected: true },
        },
        logs: [],
      } as unknown as Room;
      room.voteState.votes = { p1: 'p2', p2: 'p1', p3: 'p1', p4: 'p2' };
      const broadcastRoom = vi.fn();

      const resolved = tryResolveMayorVote(room, broadcastRoom);

      expect(resolved).toBe(false);
      expect(room.mayorId).toBeNull();
      expect(room.voteState.votes).toEqual({});
      expect(room.voteState.revoteFromTie).toEqual(expect.arrayContaining(['p1', 'p2']));
      expect(room.voteState.revoteFromTie).toHaveLength(2);
      expect(broadcastRoom).toHaveBeenCalled();
      expect(mockSchedulePhaseTransition).not.toHaveBeenCalled();
    });

    test('breaks a second tie by choosing a random candidate', () => {
      const room = {
        phase: 'mayor',
        mayorId: null,
        voteState: createVoteState(),
        players: {
          p1: { id: 'p1', name: 'Player 1', alive: true, connected: true },
          p2: { id: 'p2', name: 'Player 2', alive: true, connected: true },
          p3: { id: 'p3', name: 'Player 3', alive: true, connected: true },
          p4: { id: 'p4', name: 'Player 4', alive: true, connected: true },
        },
        logs: [],
      } as unknown as Room;
      room.voteState.revoteFromTie = ['p1', 'p2'];
      room.voteState.votes = { p1: 'p1', p2: 'p2', p3: 'p1', p4: 'p2' };
      const broadcastRoom = vi.fn();
      const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);

      try {
        const resolved = tryResolveMayorVote(room, broadcastRoom);

        expect(resolved).toBe(true);
        expect(room.mayorId).toBe('p1');
        expect(mockSchedulePhaseTransition).toHaveBeenCalledWith(room, 'postMayor', broadcastRoom);
      } finally {
        randomSpy.mockRestore();
      }
    });

    test('host may end the election early only while more than half have not voted', () => {
      const room = {
        phase: 'mayor',
        mayorId: null,
        voteState: createVoteState(),
        players: {
          p1: { id: 'p1', name: 'Player 1', alive: true, connected: true },
          p2: { id: 'p2', name: 'Player 2', alive: true, connected: true },
          p3: { id: 'p3', name: 'Player 3', alive: true, connected: true },
        },
        logs: [],
      } as unknown as Room;
      // 2 of 3 voted: the last vote could still change the result.
      room.voteState.votes = { p1: 'p3', p2: 'p2' };
      const broadcastRoom = vi.fn();
      expect(tryResolveMayorVote(room, broadcastRoom, { allowEarly: true })).toBe(false);
      expect(room.mayorId).toBeNull();

      // 1 of 3 voted: more than half are missing, the host may end the election.
      room.voteState.votes = { p1: 'p3' };
      const resolved = tryResolveMayorVote(room, broadcastRoom, { allowEarly: true });

      expect(resolved).toBe(true);
      expect(room.mayorId).toBe('p3');
      expect(mockSchedulePhaseTransition).toHaveBeenCalledWith(room, 'postMayor', broadcastRoom);
    });

    test('resolves when all connected players vote and some are disconnected', () => {
      const room = {
        phase: 'mayor',
        mayorId: null,
        voteState: createVoteState(),
        players: {
          p1: { id: 'p1', name: 'Player 1', alive: true, connected: true },
          p2: { id: 'p2', name: 'Player 2', alive: true, connected: true },
          p3: { id: 'p3', name: 'Player 3', alive: true, connected: false },
        },
        logs: [],
      } as unknown as Room;
      room.voteState.votes = { p1: 'p2', p2: 'p2' };
      const broadcastRoom = vi.fn();

      const resolved = tryResolveMayorVote(room, broadcastRoom);

      expect(resolved).toBe(true);
      expect(room.mayorId).toBe('p2');
      expect(mockSchedulePhaseTransition).toHaveBeenCalledWith(room, 'postMayor', broadcastRoom);
    });
  });
});
