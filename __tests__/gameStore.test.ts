// Pinia is only a dependency of the ui-vue package.
import { createPinia } from '../ui-vue/node_modules/pinia';
import { useGameStore } from '../ui-vue/src/stores/game';
import type { RoomView } from '../core/src/types';

const view = (overrides: Partial<RoomView>): RoomView =>
  ({
    code: 'ABCD',
    phase: 'armor',
    phaseStep: null,
    phaseTransition: null,
    players: [],
    loversAssigned: false,
    loverName: null,
    voteState: { revoteFromTie: null, submitted: 0, required: 0, yourVote: undefined },
    wolfVotes: null,
    self: null,
    ...overrides,
  }) as unknown as RoomView;

const progress = { acknowledged: 0, required: 3, youAcknowledged: false, endsAt: null };

describe('game store Lovers popup', () => {
  test('opens for every player once Amor has chosen and closes when the wolves wake', () => {
    const store = useGameStore(createPinia());
    store.updateRoom(view({ phase: 'armor' }));
    expect(store.loversRevealPrompt).toBe(false);

    store.updateRoom(
      view({
        phase: 'armor',
        phaseTransition: 'postArmor',
        loversAssigned: true,
        loversReveal: progress,
      })
    );
    expect(store.loversRevealPrompt).toBe(true);

    store.updateRoom(view({ phase: 'night', phaseStep: 'transition', loversAssigned: true }));
    expect(store.loversRevealPrompt).toBe(true);

    store.updateRoom(view({ phase: 'night', phaseStep: 'wolves', loversAssigned: true }));
    expect(store.loversRevealPrompt).toBe(false);
  });

  test('does not reopen after a reconnect for a player who already confirmed', () => {
    const store = useGameStore(createPinia());
    store.updateRoom(
      view({
        phase: 'armor',
        phaseTransition: 'postArmor',
        loversAssigned: true,
        loversReveal: { endsAt: null, acknowledged: 1, required: 5, youAcknowledged: true },
      })
    );
    expect(store.loversRevealPrompt).toBe(false);
  });

  test('role popup opens at game start and not again for a player who is already ready', () => {
    const fresh = useGameStore(createPinia());
    fresh.updateRoom(view({ phase: 'roleReveal' }));
    expect(fresh.roleRevealPrompt).toBe(true);

    const reconnected = useGameStore(createPinia());
    reconnected.updateRoom(
      view({
        phase: 'roleReveal',
        self: { id: 'p', role: 'seer', team: 'village', alive: true, ready: true },
      })
    );
    expect(reconnected.roleRevealPrompt).toBe(false);
  });

  test('stays closed when Amor was skipped', () => {
    const store = useGameStore(createPinia());
    store.updateRoom(view({ phase: 'armor', phaseTransition: 'postArmor', loversAssigned: false }));
    expect(store.loversRevealPrompt).toBe(false);
  });
});

describe('game store popups after a resume', () => {
  // The click closed the popup, but the confirmation never reached the server.
  test('reopen when the snapshot after a resume shows no confirmation', () => {
    const store = useGameStore(createPinia());
    const role = view({ phase: 'roleReveal', self: { ready: false } as RoomView['self'] });
    store.updateRoom(role);
    store.roleRevealPrompt = false;
    store.updateRoom(role);
    expect(store.roleRevealPrompt).toBe(false);
    store.resyncPrompts = true;
    store.updateRoom(role);
    expect(store.roleRevealPrompt).toBe(true);

    const lovers = view({
      phaseTransition: 'postArmor',
      loversAssigned: true,
      loversReveal: { acknowledged: 0, required: 2, youAcknowledged: false, endsAt: null },
    });
    store.updateRoom(lovers);
    store.loversRevealPrompt = false;
    store.resyncPrompts = true;
    store.updateRoom(lovers);
    expect(store.loversRevealPrompt).toBe(true);
  });

  test('stay closed after a resume when the server has the confirmation', () => {
    const store = useGameStore(createPinia());
    store.updateRoom(view({ phase: 'roleReveal', self: { ready: false } as RoomView['self'] }));
    store.roleRevealPrompt = false;
    store.resyncPrompts = true;
    store.updateRoom(view({ phase: 'roleReveal', self: { ready: true } as RoomView['self'] }));
    expect(store.roleRevealPrompt).toBe(false);
  });
});

describe('game store popups follow the server', () => {
  test('a resume closes a popup that was confirmed in another tab', () => {
    const store = useGameStore(createPinia());
    store.updateRoom(view({ phase: 'roleReveal', self: { ready: false } as RoomView['self'] }));
    expect(store.roleRevealPrompt).toBe(true);
    store.resyncPrompts = true;
    store.updateRoom(view({ phase: 'roleReveal', self: { ready: true } as RoomView['self'] }));
    expect(store.roleRevealPrompt).toBe(false);

    const lovers = { phaseTransition: 'postArmor' as const, loversAssigned: true };
    store.updateRoom(view({ ...lovers, loversReveal: progress }));
    expect(store.loversRevealPrompt).toBe(true);
    store.resyncPrompts = true;
    store.updateRoom(view({ ...lovers, loversReveal: { ...progress, youAcknowledged: true } }));
    expect(store.loversRevealPrompt).toBe(false);
  });

  test('the Lovers popup closes when a Lover leaves and the couple dissolves', () => {
    const store = useGameStore(createPinia());
    store.updateRoom(
      view({ phaseTransition: 'postArmor', loversAssigned: true, loversReveal: progress })
    );
    expect(store.loversRevealPrompt).toBe(true);
    store.updateRoom(
      view({ phaseTransition: 'postArmor', loversAssigned: false, loversReveal: null })
    );
    expect(store.loversRevealPrompt).toBe(false);
  });
});

describe('game store popups close with their phase', () => {
  test('the role popup closes when the role reveal ends (timeout or all ready)', () => {
    const store = useGameStore(createPinia());
    store.updateRoom(view({ phase: 'roleReveal', self: { ready: false } as RoomView['self'] }));
    expect(store.roleRevealPrompt).toBe(true);
    store.updateRoom(
      view({
        phase: 'roleReveal',
        phaseTransition: 'postReveal',
        self: { ready: false } as RoomView['self'],
      })
    );
    expect(store.roleRevealPrompt).toBe(false);
  });

  test('a dissolved couple closes the Lovers popup also after the night began', () => {
    const store = useGameStore(createPinia());
    store.updateRoom(
      view({ phaseTransition: 'postArmor', loversAssigned: true, loversReveal: progress })
    );
    expect(store.loversRevealPrompt).toBe(true);
    store.updateRoom(view({ phase: 'night', phaseStep: 'transition', loversAssigned: false }));
    expect(store.loversRevealPrompt).toBe(false);
  });
});

describe('game store session persistence', () => {
  afterEach(() => vi.unstubAllGlobals());

  test('a failed storage write does not interrupt a room update or in-tab resume', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      },
    });
    const store = useGameStore(createPinia());
    store.setPlayer('p', 'Player', 'token');
    store.updateRoom(
      view({
        phase: 'day',
        self: { id: 'p', role: 'hunter', team: 'village', alive: false, ready: true },
        awaitingHunterShot: true,
      })
    );

    expect(store.hunterPrompt).toBe(true);
    expect(store.loadSession()).toEqual({
      playerId: 'p',
      name: 'Player',
      roomCode: 'ABCD',
      resumeToken: 'token',
    });
  });

  test('a failed storage removal still clears the in-tab saved session', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => JSON.stringify({ playerId: 'p', roomCode: 'ABCD', resumeToken: 'token' }),
      removeItem: () => {
        throw new DOMException('Storage blocked', 'SecurityError');
      },
    });
    const store = useGameStore(createPinia());
    expect(store.loadSession()).not.toBeNull();
    store.clearSession();
    expect(store.loadSession()).toBeNull();
  });
});
