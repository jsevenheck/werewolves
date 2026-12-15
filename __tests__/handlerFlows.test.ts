/**
 * Game flows through the real socket handlers and managers (no manager
 * mocks): only the Socket.IO namespace and sockets are fakes.
 */
import { setupSocketHandlers } from '../server/src/handlers/socketHandlers';
import { createRoom, deleteRoom } from '../server/src/models/room';
import { createPlayer } from '../server/src/models/player';
import { resolveDayKill } from '../server/src/managers/voteManager';
import type { Player, Role, Room } from '../core/src/types';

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
  return { room, io, handlersFor };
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
});
