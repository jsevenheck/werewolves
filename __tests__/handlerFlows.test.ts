/**
 * Game flows through the real socket handlers and managers (no manager
 * mocks): only the Socket.IO namespace and sockets are fakes.
 */
import { setupSocketHandlers } from '../server/src/handlers/socketHandlers';
import { createRoom, deleteRoom } from '../server/src/models/room';
import { createPlayer, deleteSocketIndex, setSocketIndex } from '../server/src/models/player';
import { resolveDayKill } from '../server/src/managers/voteManager';
import { schedulePhaseTransition, startRoleRevealTimer } from '../server/src/managers/phaseManager';
import type { Player, Role, Room } from '../core/src/types';

// Some flows move between rooms and need distinct codes and player IDs.
vi.unmock('nanoid');

type Handler = (...args: any[]) => void;

function makeIo() {
  const sockets = new Map<string, { emit: ReturnType<typeof vi.fn> }>();
  const io = { sockets: { get: (id: string) => sockets.get(id) } } as unknown as any;
  return { io, sockets };
}

// A running game (by default a day) with the given players (id -> role);
// every player has a socket.
function startDay(
  roles: Record<string, Role>,
  mayorId: string | null,
  phase: Room['phase'] = 'day'
) {
  const { io, sockets } = makeIo();
  const ids = Object.keys(roles);
  const { room } = createRoom(ids[0], `socket-${ids[0]}`, createPlayer);
  room.players = {};
  for (const id of ids) {
    const player: Player = createPlayer(id, `socket-${id}`, id === ids[0]);
    player.id = id;
    player.role = roles[id];
    player.team = roles[id] === 'werewolf' ? 'wolves' : 'village';
    room.players[id] = player;
    sockets.set(`socket-${id}`, { emit: vi.fn() });
    setSocketIndex(`socket-${id}`, room.code, id);
  }
  room.hostId = ids[0];
  room.phase = phase;
  room.dayCount = phase === 'day' ? 1 : 0;
  room.mayorId = mayorId;
  const handlersFor = (id: string) => {
    const handlers: Record<string, Handler> = {};
    const socket = {
      id: `socket-${id}`,
      data: {},
      handshake: { auth: {} },
      emit: vi.fn(),
      join: vi.fn(),
      on: (event: string, handler: Handler) => {
        handlers[event] = handler;
      },
    };
    setupSocketHandlers(io, socket as any);
    return handlers;
  };
  return { room, io, sockets, handlersFor };
}

describe('handler flows with real managers', () => {
  let room: Room | null = null;
  afterEach(() => {
    if (room) deleteRoom(room.code);
    room = null;
    vi.useRealTimers();
  });

  test('a second Hunter shot by the first Hunter still shoots before the Mayor succession', () => {
    vi.useFakeTimers();
    const game = startDay({ hA: 'hunter', hB: 'hunter', w: 'werewolf', v: 'villager' }, 'hA');
    room = game.room;

    // The village votes out Hunter A, who is the Mayor.
    resolveDayKill(room, 'hA', vi.fn(), game.io);
    expect(room.awaitingHunterShot).toBe('hA');

    // A shoots Hunter B: B shoots next; no succession prompt and no winner yet.
    game.handlersFor('hA').hunterShoot({ roomCode: room.code, playerId: 'hA', targetId: 'hB' });
    expect(room.winner).toBeNull();
    expect(room.awaitingHunterShot).toBe('hB');
    expect(room.awaitingMayorSelection).toBeNull();

    // B shoots the last Werewolf: the village wins.
    game.handlersFor('hB').hunterShoot({ roomCode: room.code, playerId: 'hB', targetId: 'w' });
    expect(room.winner?.team).toBe('village');
  });

  test('after the second Hunter times out the succession follows (never both prompts)', () => {
    vi.useFakeTimers();
    const game = startDay(
      { hA: 'hunter', hB: 'hunter', w: 'werewolf', v: 'villager', v2: 'villager' },
      'hA'
    );
    room = game.room;

    resolveDayKill(room, 'hA', vi.fn(), game.io);
    game.handlersFor('hA').hunterShoot({ roomCode: room.code, playerId: 'hA', targetId: 'hB' });
    expect(room.awaitingHunterShot).toBe('hB');
    expect(room.awaitingMayorSelection).toBeNull();

    // B lets the shot time out: now the dead Mayor names a successor.
    vi.advanceTimersByTime(61_000);
    expect(room.awaitingHunterShot).toBeNull();
    expect(room.awaitingMayorSelection).toBe('hA');
    expect(room.winner).toBeNull();
  });

  test('a mixed couple that Amor links 2 against 1 wins at once', () => {
    const game = startDay({ am: 'armor', w: 'werewolf', v: 'villager' }, null, 'armor');
    room = game.room;

    game
      .handlersFor('am')
      .submitArmor({ roomCode: room.code, playerId: 'am', targets: ['w', 'v'] });

    expect(room.winner?.team).toBe('lovers');
    expect(room.phaseTransition).toBeNull();
  });

  test('a player leaving after Amor chose can make the mixed couple win', () => {
    vi.useFakeTimers();
    const game = startDay(
      { am: 'armor', w: 'werewolf', v: 'villager', x: 'villager' },
      null,
      'armor'
    );
    room = game.room;

    game
      .handlersFor('am')
      .submitArmor({ roomCode: room.code, playerId: 'am', targets: ['w', 'v'] });
    expect(room.winner).toBeNull();
    game.handlersFor('x').leaveRoom({ roomCode: room.code, playerId: 'x' }, vi.fn());

    expect(room.winner?.team).toBe('lovers');
    // The first night never starts.
    vi.advanceTimersByTime(60_000);
    expect(room.phase).toBe('ended');
  });

  test('a same-team couple gets no win of its own when Amor links it', () => {
    const game = startDay(
      { am: 'armor', w: 'werewolf', v: 'villager', v2: 'villager' },
      null,
      'armor'
    );
    room = game.room;

    game.handlersFor('am').submitArmor({
      roomCode: room.code,
      playerId: 'am',
      targets: ['v', 'v2'],
    });

    expect(room.winner).toBeNull();
    expect(room.phaseTransition).toBe('postArmor');
  });

  test('a day vote that is neither abstain nor a living player is rejected', () => {
    const game = startDay(
      { a: 'villager', b: 'villager', c: 'villager', d: 'villager', w: 'werewolf' },
      null
    );
    room = game.room;
    const vote = (id: string, targetId: unknown) =>
      game.handlersFor(id).submitDayVote({ roomCode: room!.code, playerId: id, targetId });

    vote('a', '');
    vote('b', 'nobody');
    vote('c', undefined);
    expect(room.voteState.votes).toEqual({});

    vote('a', 'w');
    vote('b', 'w');
    vote('c', null);
    vote('d', null);
    vote('w', null);
    // Three of five abstain: nobody is eliminated.
    expect(room.players.w.alive).toBe(true);
    expect(room.dayVoteResolved).toBe(true);
  });

  const night = (roles: Record<string, Role>, step: Room['phaseStep'] = 'wolves') => {
    const game = startDay(roles, null, 'night');
    game.room.phaseStep = step;
    return game;
  };
  const wolfVote = (game: ReturnType<typeof night>, id: string, targetId: unknown) =>
    game.handlersFor(id).submitWolfVote({ roomCode: game.room.code, playerId: id, targetId });

  test('Werewolves must always pick a victim', () => {
    const game = night({ w: 'werewolf', a: 'villager', b: 'villager', c: 'villager' });
    room = game.room;

    wolfVote(game, 'w', null);
    wolfVote(game, 'w', '');
    wolfVote(game, 'w', 'w');
    expect(room.wolfVotes).toEqual({});
    expect(room.phaseStep).toBe('wolves');
  });

  test('a disconnected Werewolf does not block the others once one voted', () => {
    vi.useFakeTimers();
    const game = night({
      w1: 'werewolf',
      w2: 'werewolf',
      a: 'villager',
      b: 'villager',
      c: 'villager',
    });
    room = game.room;

    wolfVote(game, 'w1', 'a');
    expect(room.wolfTarget).toBeNull();
    // w2 loses the connection: after the grace period w1's vote decides.
    game.handlersFor('w2').disconnect();
    vi.advanceTimersByTime(6_000);
    expect(room.players.w2.connected).toBe(false);
    expect(room.wolfTarget).toBe('a');
    expect(room.phaseStep).not.toBe('wolves');
  });

  test('with no Werewolf vote the night waits for the host', () => {
    vi.useFakeTimers();
    const game = night({ w: 'werewolf', a: 'villager', b: 'villager', c: 'villager' });
    room = game.room;

    game.handlersFor('w').disconnect();
    vi.advanceTimersByTime(6_000);

    expect(room.players.w.connected).toBe(false);
    expect(room.phaseStep).toBe('wolves');
  });

  test("the Seer's result popup closes by itself after 30 seconds", () => {
    vi.useFakeTimers();
    const game = night({ s: 'seer', w: 'werewolf', a: 'villager', b: 'villager' }, 'seer');
    room = game.room;

    game.handlersFor('s').submitSeerInspect({ roomCode: room.code, playerId: 's', targetId: 'w' });
    expect(room.seerAwaitingDismiss).toBe(true);
    expect(room.seerResultEndsAt).not.toBeNull();

    vi.advanceTimersByTime(29_000);
    expect(room.phaseStep).toBe('seer');
    vi.advanceTimersByTime(1_000);
    expect(room.seerAwaitingDismiss).toBe(false);
    expect(room.seerResultEndsAt).toBeNull();
    expect(room.phaseStep).not.toBe('seer');
  });

  test('a Seer who joins another room does not leave her result step hanging', () => {
    vi.useFakeTimers();
    const game = night({ s: 'seer', w: 'werewolf', a: 'villager', b: 'villager' }, 'seer');
    room = game.room;
    room.seerAwaitingDismiss = true;
    room.seerActed = true;

    const { room: destination } = createRoom('New Host', 'socket-other-host', createPlayer);
    try {
      expect(destination.code).not.toBe(room.code);
      const joined = vi.fn();
      game.handlersFor('s').joinRoom({ name: 'New', code: destination.code }, joined);

      expect(joined).toHaveBeenCalledWith(expect.objectContaining({ roomCode: destination.code }));
      expect(room.players.s.connected).toBe(false);
      expect(room.seerAwaitingDismiss).toBe(false);
      expect(room.phaseStep).not.toBe('seer');
    } finally {
      deleteSocketIndex('socket-s');
      deleteRoom(destination.code);
    }
  });

  test.each(['timer', 'hostSkip'] as const)(
    'a line-up the pack already wins never starts the first night (%s)',
    (path) => {
      vi.useFakeTimers();
      const game = startDay(
        { w1: 'werewolf', w2: 'werewolf', w3: 'werewolf', v1: 'villager', v2: 'villager' },
        null,
        'roleReveal'
      );
      room = game.room;
      room.passiveRoleConfig = { ...room.passiveRoleConfig, mayor: false };
      // Every state the players are sent (timer path: the broadcast callback).
      const sentSteps: (string | null)[] = [];
      schedulePhaseTransition(room, 'postReveal', (r) => sentSteps.push(r.phaseStep));
      if (path === 'timer') vi.runOnlyPendingTimers();
      else game.handlersFor('w1').hostSkipStep({ roomCode: room.code, playerId: 'w1' });
      for (const socket of game.sockets.values()) {
        for (const [event, view] of socket.emit.mock.calls) {
          if (event === 'roomUpdate') sentSteps.push(view.phaseStep);
        }
      }

      expect(room.winner?.team).toBe('wolves');
      expect(room.phase).toBe('ended');
      expect(room.phaseStep).toBeNull();
      expect(sentSteps.length).toBeGreaterThan(0);
      expect(sentSteps).not.toContain('wolves');
    }
  );

  test('a game decided by a leave during the role reveal sends no role reveal deadline', () => {
    vi.useFakeTimers();
    const game = startDay(
      { w1: 'werewolf', w2: 'werewolf', v1: 'villager', v2: 'villager', v3: 'villager' },
      null,
      'roleReveal'
    );
    room = game.room;
    startRoleRevealTimer(room, vi.fn());
    expect(room.roleRevealEndsAt).not.toBeNull();

    game.handlersFor('v3').leaveRoom({ roomCode: room.code, playerId: 'v3' }, vi.fn());

    expect(room.winner?.team).toBe('wolves');
    expect(room.roleRevealEndsAt).toBeNull();
  });

  describe('Jesus', () => {
    // One night without other roles: the Werewolf kills `victim`, then the day begins.
    const playNight = (game: ReturnType<typeof night>, victim: string) => {
      wolfVote(game, 'w', victim);
      vi.advanceTimersByTime(15_000);
    };
    // Everyone alive votes (`target` null = abstain), then the host starts the night.
    const playDay = (game: ReturnType<typeof night>, target: string | null) => {
      const code = game.room.code;
      for (const p of Object.values(game.room.players).filter((x) => x.alive)) {
        const targetId = p.id === target ? null : target;
        game.handlersFor(p.id).submitDayVote({ roomCode: code, playerId: p.id, targetId });
      }
      if (game.room.winner) return;
      const host = game.room.hostId!;
      game.handlersFor(host).hostProceedToNight({ roomCode: code, playerId: host });
      vi.advanceTimersByTime(10_000);
      expect(game.room.phaseStep).toBe('wolves');
    };
    const start = (roles: Record<string, Role>) => {
      vi.useFakeTimers();
      const game = night(roles);
      game.room.discussionTimerSeconds = 0;
      room = game.room;
      return game;
    };

    test('killed in the first night he is back on day 3, just in time to stop the parity', () => {
      const game = start({
        w: 'werewolf',
        j: 'jesus',
        a: 'villager',
        b: 'villager',
        c: 'villager',
      });
      const { players } = game.room;

      playNight(game, 'j');
      expect(game.room.jesusReturnDay).toBe(3);
      playDay(game, null);
      playNight(game, 'a');
      expect(game.room.dayCount).toBe(2);
      expect(players.j.alive).toBe(false);
      // The Werewolf cannot choose a dead Jesus, and he cannot vote.
      game
        .handlersFor('j')
        .submitDayVote({ roomCode: game.room.code, playerId: 'j', targetId: 'w' });
      expect(game.room.voteState.votes.j).toBeUndefined();
      playDay(game, null);
      playNight(game, 'b');

      // Werewolf against c, but Jesus returns this morning.
      expect(game.room.winner).toBeNull();
      expect(game.room.phase).toBe('day');
      expect(players.j.alive).toBe(true);
      expect(game.room.logs.some((l) => l.message?.key === 'server.logs.jesusReturned')).toBe(true);

      playDay(game, 'w');
      expect(game.room.winner?.team).toBe('village');
    });

    test('voted out on day 1 he is back on day 4, and his second death is final', () => {
      const game = start({
        w: 'werewolf',
        j: 'jesus',
        ...Object.fromEntries('abcdefghi'.split('').map((id) => [id, 'villager' as Role])),
      });
      const jesus = game.room.players.j;

      playNight(game, 'a');
      playDay(game, 'j');
      expect(game.room.jesusReturnDay).toBe(4);
      playNight(game, 'b');
      playDay(game, null);
      playNight(game, 'c');
      playDay(game, null);
      expect(jesus.alive).toBe(false);
      playNight(game, 'd');
      expect(game.room.dayCount).toBe(4);
      expect(jesus.alive).toBe(true);

      playDay(game, 'j');
      for (const victim of ['e', 'f', 'g']) {
        playNight(game, victim);
        expect(jesus.alive).toBe(false);
        if (!game.room.winner) playDay(game, null);
      }
      expect(game.room.jesusReturnDay).toBe(4);
    });

    test('his lost office of Mayor stays with the successor after his return', () => {
      const game = start({
        w: 'werewolf',
        j: 'jesus',
        a: 'villager',
        b: 'villager',
        c: 'villager',
        d: 'villager',
      });
      game.room.mayorId = 'j';

      playNight(game, 'j');
      expect(game.room.awaitingMayorSelection).toBe('j');
      game.handlersFor('j').selectMayor({ roomCode: game.room.code, playerId: 'j', targetId: 'c' });
      vi.advanceTimersByTime(10_000);
      playDay(game, null);
      playNight(game, 'a');
      playDay(game, null);
      playNight(game, 'b');

      expect(game.room.players.j.alive).toBe(true);
      expect(game.room.mayorId).toBe('c');
    });

    test('the village wins when the last two die in the night before his return', () => {
      const game = start({ w: 'werewolf', j: 'jesus', h: 'hunter' });
      game.room.dayCount = 2;
      game.room.jesusReturnDay = 3;
      game.room.players.j.alive = false;

      playNight(game, 'h');
      expect(game.room.awaitingHunterShot).toBe('h');
      game.handlersFor('h').hunterShoot({ roomCode: game.room.code, playerId: 'h', targetId: 'w' });

      expect(game.room.winner?.team).toBe('village');
    });

    test('a dead Jesus who leaves no longer keeps a parity open', () => {
      const game = start({ w: 'werewolf', j: 'jesus', a: 'villager' });
      game.room.phase = 'day';
      game.room.phaseStep = null;
      game.room.dayCount = 2;
      game.room.dayVoteResolved = true;
      game.room.jesusReturnDay = 3;
      game.room.players.j.alive = false;

      game.handlersFor('j').leaveRoom({ roomCode: game.room.code, playerId: 'j' }, vi.fn());

      expect(game.room.winner?.team).toBe('wolves');
    });

    test('his Lover stays dead and the couple is over when he returns', () => {
      const game = start({
        w: 'werewolf',
        j: 'jesus',
        a: 'villager',
        b: 'villager',
        c: 'villager',
      });
      game.room.lovers = { aId: 'a', bId: 'j' };
      game.room.dayCount = 2;
      game.room.jesusReturnDay = 3;
      game.room.players.j.alive = false;
      game.room.players.a.alive = false;

      playNight(game, 'b');

      expect(game.room.players.j.alive).toBe(true);
      expect(game.room.players.a.alive).toBe(false);
      expect(game.room.lovers).toBeNull();
    });

    test('a new game forgets the return', () => {
      const game = start({ w: 'werewolf', j: 'jesus' });
      game.room.phase = 'ended';
      game.room.jesusReturnDay = 3;

      game.handlersFor('w').restartGame({ roomCode: game.room.code, playerId: 'w' });

      expect(game.room.jesusReturnDay).toBeNull();
    });
  });
});
