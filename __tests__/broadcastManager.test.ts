import {
  broadcastRoom,
  buildAdminRoomView,
  sanitizeRoom,
} from '../server/src/managers/broadcastManager';
import { addLog, localizedMessage } from '../server/src/utils/helpers';
import { MAX_VISIBLE_LOGS } from '../server/src/config/constants';
import {
  registerAdminObserver,
  _resetAdminManagerForTests,
} from '../server/src/managers/adminManager';
import type { Room, Player } from '../core/src/types';

const makeRoom = (): Room => ({
  code: 'ABCD',
  phase: 'day',
  phaseStep: null,
  dayCount: 1,
  players: {},
  hostId: 'p1',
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
  },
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
  winner: null,
  lastNightDeaths: [],
  lastDayDeaths: [],
  lastDayMessage: null,
  awaitingHunterShot: null,
  logs: [],
  nextNightStep: null,
  transitionTimer: null,
  phaseTransition: null,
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

describe('broadcastManager', () => {
  test('sanitizeRoom hides roles and uses public logs for alive viewers', () => {
    const room = makeRoom();
    room.players = {
      p1: buildPlayer({ id: 'p1', name: 'Alice', role: 'villager', team: 'village', isHost: true }),
      p2: buildPlayer({ id: 'p2', name: 'Bob', role: 'werewolf', team: 'wolves' }),
    };
    room.logs.push({ ts: 1, text: 'Full log', publicText: 'Public log' });

    const view = sanitizeRoom(room, 'p1');

    const playerSelf = view.players.find((p) => p.id === 'p1');
    const playerOther = view.players.find((p) => p.id === 'p2');
    expect(playerSelf?.role).toBe('villager');
    expect(playerOther?.role).toBeNull();
    expect(view.logs[0].text).toBe('Public log');

    room.phase = 'ended';
    const endedView = sanitizeRoom(room, 'p1');
    const endedOther = endedView.players.find((p) => p.id === 'p2');
    expect(endedOther?.role).toBe('werewolf');
  });

  test('broadcastRoom keeps admin observers live with the sanitized admin view', () => {
    _resetAdminManagerForTests();
    const room = makeRoom();
    room.players = {
      p1: buildPlayer({ id: 'p1', role: 'werewolf', team: 'wolves', socketId: 'socket-p1' }),
    };
    registerAdminObserver('socket-admin', room.code, 'admin');
    const adminEmit = vi.fn();
    const playerEmit = vi.fn();
    const io = {
      sockets: new Map([
        ['socket-admin', { emit: adminEmit }],
        ['socket-p1', { emit: playerEmit }],
      ]),
    };

    broadcastRoom(room, io as never);

    expect(playerEmit).toHaveBeenCalledWith('roomUpdate', expect.anything());
    const adminView = adminEmit.mock.calls.find(([event]) => event === 'roomUpdate')?.[1];
    expect(adminView?.self).toBeNull();
    expect(adminView?.players[0].role).toBeNull();
    _resetAdminManagerForTests();
  });

  test('admin observers get only public log texts, never private names', () => {
    const room = makeRoom();
    room.phase = 'night';
    room.players = { p1: buildPlayer({ id: 'p1' }) };
    addLog(
      room,
      'Clara linked two souls together as Lovers.',
      'The Lovers have been chosen.',
      localizedMessage('server.logs.loversChosen', { name: 'Clara' }),
      localizedMessage('server.logs.loversChosenPublic')
    );
    addLog(
      room,
      'Werewolves chose to attack Ben.',
      null,
      localizedMessage('server.logs.wolfAttackTarget', { target: 'Ben' }),
      null,
      true
    );

    const logs = JSON.stringify(buildAdminRoomView(room).logs);

    expect(logs).toContain('server.logs.loversChosenPublic');
    expect(logs).not.toContain('Clara');
    expect(logs).not.toContain('Ben');
  });

  test('sanitizeRoom sends the succession countdown only to the dying Mayor', () => {
    const room = makeRoom();
    room.phase = 'day';
    room.players = {
      mayor: buildPlayer({ id: 'mayor', alive: false }),
      other: buildPlayer({ id: 'other' }),
    };
    room.awaitingMayorSelection = 'mayor';
    room.mayorSelectionEndsAt = 12345;

    expect(sanitizeRoom(room, 'mayor').mayorSelectionEndsAt).toBe(12345);
    expect(sanitizeRoom(room, 'other').mayorSelectionEndsAt).toBeNull();
  });

  test('a dead Jesus sees no secrets until his return is behind him; his role stays public', () => {
    const room = makeRoom();
    room.dayCount = 1;
    room.jesusReturnDay = 3;
    room.players = {
      j: buildPlayer({ id: 'j', role: 'jesus', alive: false }),
      dead: buildPlayer({ id: 'dead', alive: false }),
      v: buildPlayer({ id: 'v' }),
    };
    addLog(room, 'Wolves chose v.', null, null, null, true);

    expect(sanitizeRoom(room, 'dead').logs).toHaveLength(1);
    expect(sanitizeRoom(room, 'j').logs).toHaveLength(0);

    room.dayCount = 3;
    room.players.j.alive = true;
    const view = sanitizeRoom(room, 'v');
    expect(view.players.find((p) => p.id === 'j')?.role).toBe('jesus');
    expect(sanitizeRoom(room, 'j').logs).toHaveLength(0);

    // Admin observers see no roles, so his return must not name him either.
    const adminView = buildAdminRoomView(room);
    expect(adminView.jesusReturnDay).toBeUndefined();
    expect(adminView.players.every((p) => p.role === null)).toBe(true);

    // Dead for good: a normal spectator.
    room.players.j.alive = false;
    expect(sanitizeRoom(room, 'j').logs).toHaveLength(1);
  });

  test('a living Jesus who has not died yet stays hidden', () => {
    const room = makeRoom();
    room.players = {
      j: buildPlayer({ id: 'j', role: 'jesus' }),
      v: buildPlayer({ id: 'v' }),
    };
    expect(sanitizeRoom(room, 'v').players.find((p) => p.id === 'j')?.role).toBeNull();
  });

  test("sanitizeRoom sends last night's Harlot host only to the Harlot", () => {
    const room = makeRoom();
    room.phase = 'night';
    room.players = {
      h: buildPlayer({ id: 'h', role: 'harlot' }),
      other: buildPlayer({ id: 'other' }),
    };
    room.lastHarlotVisitedTarget = 'other';

    expect(sanitizeRoom(room, 'h').lastHarlotVisitedTarget).toBe('other');
    expect(sanitizeRoom(room, 'other').lastHarlotVisitedTarget).toBeNull();
  });

  test('wolf vote progress does not count an offline Werewolf without a vote', () => {
    const room = makeRoom();
    room.phase = 'night';
    room.phaseStep = 'wolves';
    room.players = {
      w1: buildPlayer({ id: 'w1', role: 'werewolf', team: 'wolves' }),
      w2: buildPlayer({ id: 'w2', role: 'werewolf', team: 'wolves' }),
      w3: buildPlayer({ id: 'w3', role: 'werewolf', team: 'wolves', connected: false }),
      v: buildPlayer({ id: 'v' }),
    };
    room.wolfVotes = { w1: 'v' };

    expect(sanitizeRoom(room, 'w1').wolfVoteState).toMatchObject({ submitted: 1, required: 2 });
    // An offline Werewolf who already voted still counts.
    room.wolfVotes = { w1: 'v', w3: 'v' };
    expect(sanitizeRoom(room, 'w1').wolfVoteState).toMatchObject({ submitted: 2, required: 3 });
  });

  test('sanitizeRoom restores a pending Seer result only for the acting Seer', () => {
    const room = makeRoom();
    room.phase = 'night';
    room.phaseStep = 'seer';
    room.seerAwaitingDismiss = true;
    room.players = {
      seer: buildPlayer({
        id: 'seer',
        role: 'seer',
        team: 'village',
        seerResult: { name: 'Wolf', result: 'Werewolf' },
      }),
      other: buildPlayer({ id: 'other', role: 'villager', team: 'village' }),
    };

    const seerView = sanitizeRoom(room, 'seer');
    const otherView = sanitizeRoom(room, 'other');

    expect(seerView.self?.seerResultPending).toBe(true);
    expect(seerView.seerResult).toEqual({ name: 'Wolf', result: 'Werewolf' });
    expect(otherView.self?.seerResultPending).toBe(false);
    expect(otherView.seerResult).toBeNull();
  });

  test('sanitizeRoom exposes lover info to linked players', () => {
    const room = makeRoom();
    room.players = {
      p1: buildPlayer({ id: 'p1', name: 'Alice', role: 'villager', team: 'village', isHost: true }),
      p2: buildPlayer({ id: 'p2', name: 'Bob', role: 'villager', team: 'village' }),
      p3: buildPlayer({ id: 'p3', name: 'Cara', role: 'villager', team: 'village' }),
    };
    room.lovers = { aId: 'p1', bId: 'p2' };

    const viewLover = sanitizeRoom(room, 'p1');
    expect(viewLover.loversKnown).toBe(true);
    expect(viewLover.loverName).toBe('Bob');

    const viewOther = sanitizeRoom(room, 'p3');
    expect(viewOther.loversKnown).toBe(false);
    expect(viewOther.loverName).toBeNull();
  });

  test('dead viewers see deadOnly action logs; alive viewers do not', () => {
    const room = makeRoom();
    room.phase = 'day';
    room.players = {
      p1: buildPlayer({ id: 'p1', name: 'Alice', role: 'villager', team: 'village', isHost: true }),
      p2: buildPlayer({ id: 'p2', name: 'Bob', role: 'werewolf', team: 'wolves', alive: false }),
    };
    room.logs.push({
      ts: 1,
      text: 'Public death',
      publicText: 'Public death',
      message: null,
      publicMessage: null,
    });
    room.logs.push({
      ts: 2,
      text: 'Wolves chose Bob.',
      publicText: null,
      message: { key: 'server.logs.wolfAttackTarget', params: { target: 'Bob' } },
      deadOnly: true,
    });

    const deadView = sanitizeRoom(room, 'p2');
    const aliveView = sanitizeRoom(room, 'p1');

    // Dead viewer sees the deadOnly action log; alive viewer does not.
    expect(deadView.logs.map((l) => l.text)).toContain('server.logs.wolfAttackTarget');
    expect(aliveView.logs.map((l) => l.text)).not.toContain('server.logs.wolfAttackTarget');
    // Both still see the public log.
    expect(deadView.logs.map((l) => l.text)).toContain('Public death');
    expect(aliveView.logs.map((l) => l.text)).toContain('Public death');
  });

  test('hidden entries do not push out what the living may see', () => {
    const room = makeRoom();
    room.phase = 'night';
    room.players = { p1: buildPlayer({ id: 'p1' }) };
    for (let i = 0; i < MAX_VISIBLE_LOGS; i += 1) addLog(room, `Public ${i}`);
    addLog(room, 'Wolves chose Bob.', null, null, null, true);

    const texts = sanitizeRoom(room, 'p1').logs.map((log) => log.text);
    expect(texts).toHaveLength(MAX_VISIBLE_LOGS);
    expect(texts).not.toContain('Wolves chose Bob.');
  });

  test('player role tags are revealed for dead players before game end', () => {
    const room = makeRoom();
    room.phase = 'day';
    room.players = {
      p1: buildPlayer({ id: 'p1', name: 'Alice', role: 'villager', team: 'village', isHost: true }),
      p2: buildPlayer({ id: 'p2', name: 'Bob', role: 'werewolf', team: 'wolves', alive: false }),
    };

    // Alive viewers see the dead player's role on the card mid-game.
    const aliveView = sanitizeRoom(room, 'p1');
    const aliveBob = aliveView.players.find((p) => p.id === 'p2');
    expect(aliveBob?.role).toBe('werewolf');

    // Living players' roles remain hidden mid-game.
    const deadView = sanitizeRoom(room, 'p2');
    const deadAlice = deadView.players.find((p) => p.id === 'p1');
    expect(deadAlice?.role).toBeNull();

    // At game end everyone's role is revealed on the cards.
    room.phase = 'ended';
    const endedView = sanitizeRoom(room, 'p1');
    const endedBob = endedView.players.find((p) => p.id === 'p2');
    expect(endedBob?.role).toBe('werewolf');
  });
});
