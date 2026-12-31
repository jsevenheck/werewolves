import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../core/src/events';
import type { RoomView } from '../core/src/types';
import {
  cancelPendingDisconnect,
  setupSocketHandlers,
} from '../server/src/handlers/socketHandlers';
import { deleteRoom, getAllRooms } from '../server/src/models/room';

// The shared test setup returns one fixed ID for each call. This suite needs
// distinct rooms and players, just like the normal Socket.IO lifecycle.
vi.unmock('nanoid');

type PlayerSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let server: Server<ClientToServerEvents, ServerToClientEvents>;
let url: string;
const clients: PlayerSocket[] = [];

beforeEach(async () => {
  const http = createServer();
  server = new Server(http);
  const game = server.of('/g/werewolves');
  game.on('connection', (socket) => setupSocketHandlers(game, socket));
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', resolve);
  });
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/g/werewolves`;
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect();
  await server.close();
  for (const room of getAllRooms().values()) {
    for (const playerId of Object.keys(room.players)) cancelPendingDisconnect(playerId);
    deleteRoom(room.code);
  }
});

async function openPlayer(): Promise<PlayerSocket> {
  const socket: PlayerSocket = io(url, {
    transports: ['websocket'],
    reconnection: false,
    timeout: 2_000,
  });
  clients.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}

function nextRoomUpdate(socket: PlayerSocket): Promise<RoomView> {
  return new Promise((resolve) => socket.once('roomUpdate', resolve));
}

async function createLobby(host: PlayerSocket, name: string) {
  const firstView = nextRoomUpdate(host);
  const session = await host.timeout(2_000).emitWithAck('createRoom', { name });
  if ('error' in session || !session.roomCode || !session.playerId || !session.resumeToken) {
    throw new Error('Expected createRoom to open a lobby');
  }
  await firstView;
  return {
    roomCode: session.roomCode,
    playerId: session.playerId,
    resumeToken: session.resumeToken,
    name,
  };
}

test('a double-submit creates one lobby and returns the same host session', async () => {
  const host = await openPlayer();
  const [first, repeated] = await Promise.all([
    host.timeout(2_000).emitWithAck('createRoom', { name: 'Host' }),
    host.timeout(2_000).emitWithAck('createRoom', { name: ' Host ' }),
  ]);
  if ('error' in first || !first.roomCode) throw new Error('Expected the first create to succeed');
  expect(repeated).toEqual(first);
  expect([...getAllRooms().keys()]).toEqual([first.roomCode]);
});

test('a double-submit joins exactly once and keeps the guest able to leave', async () => {
  const [host, guest] = await Promise.all([openPlayer(), openPlayer()]);
  const { roomCode } = await createLobby(host, 'Host');
  const hostUpdate = nextRoomUpdate(host);
  const payload = { code: roomCode, name: 'Guest' };
  const [first, repeated] = await Promise.all([
    guest.timeout(2_000).emitWithAck('joinRoom', payload),
    guest.timeout(2_000).emitWithAck('joinRoom', payload),
  ]);
  if ('error' in first || !first.playerId) throw new Error('Expected the first join to succeed');
  expect(repeated).toEqual(first);
  expect((await hostUpdate).players).toEqual([
    expect.objectContaining({ name: 'Host', connected: true }),
    expect.objectContaining({ name: 'Guest', connected: true }),
  ]);
  const afterLeave = nextRoomUpdate(host);
  await expect(
    guest.timeout(2_000).emitWithAck('leaveRoom', { roomCode, playerId: first.playerId })
  ).resolves.toEqual({ ok: true });
  expect((await afterLeave).players.map((player) => player.name)).toEqual(['Host']);
});

test.each(['join', 'create', 'resume'] as const)(
  'a failed %s keeps the host in their lobby',
  async (action) => {
    const [host, other] = await Promise.all([openPlayer(), openPlayer()]);
    const original = await createLobby(host, 'Host');
    const destination = await createLobby(other, 'Taken');
    expect(destination.roomCode).not.toBe(original.roomCode);

    if (action === 'join') {
      await expect(
        host.timeout(2_000).emitWithAck('joinRoom', { code: destination.roomCode, name: 'Taken' })
      ).resolves.toMatchObject({ error: 'server.errors.nameAlreadyTaken' });
    } else if (action === 'create') {
      await expect(
        host.timeout(2_000).emitWithAck('createRoom', { name: '   ' })
      ).resolves.toMatchObject({
        error: 'server.errors.nameRequired',
      });
    } else {
      // Close the destination normally by removing its last player. The saved
      // session points at a lobby that no longer exists.
      await expect(other.timeout(2_000).emitWithAck('leaveRoom', destination)).resolves.toEqual({
        ok: true,
      });
      await expect(
        host.timeout(2_000).emitWithAck('resumePlayer', destination)
      ).resolves.toMatchObject({
        error: 'server.errors.roomNotFound',
      });
    }
    // The host can still perform an ordinary action with the original session.
    await expect(host.timeout(2_000).emitWithAck('leaveRoom', original)).resolves.toEqual({
      ok: true,
    });
    expect(getAllRooms().has(original.roomCode)).toBe(false);
  }
);

test('a guest becomes acting host after the grace period and the owner reclaims on resume', async () => {
  const [host, guest] = await Promise.all([openPlayer(), openPlayer()]);
  const ownerSession = await createLobby(host, 'Host');
  const guestJoined = nextRoomUpdate(guest);
  const guestSession = await guest
    .timeout(2_000)
    .emitWithAck('joinRoom', { code: ownerSession.roomCode, name: 'Guest' });
  if ('error' in guestSession || !guestSession.playerId) throw new Error('Expected guest to join');
  expect((await guestJoined).hostId).toBe(ownerSession.playerId);

  const handedOff = nextRoomUpdate(guest);
  host.disconnect();
  expect(await handedOff).toMatchObject({
    hostId: guestSession.playerId,
    players: [expect.objectContaining({ name: 'Host', connected: false }), expect.anything()],
  });

  const returning = await openPlayer();
  const reclaimed = nextRoomUpdate(guest);
  const resumed = nextRoomUpdate(returning);
  await expect(returning.timeout(2_000).emitWithAck('resumePlayer', ownerSession)).resolves.toEqual(
    {
      ok: true,
    }
  );
  expect(await reclaimed).toMatchObject({
    hostId: ownerSession.playerId,
    players: [expect.objectContaining({ name: 'Host', connected: true }), expect.anything()],
  });
  expect(await resumed).toMatchObject({
    hostId: ownerSession.playerId,
    self: { id: ownerSession.playerId },
  });
}, 10_000);
