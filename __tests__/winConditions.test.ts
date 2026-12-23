import { checkWinners } from '../server/src/managers/deathManager';
import type { Player, Role, Room, Team } from '../core/src/types';

// Mirrors the example matrix in docs/win-conditions.md: keep both in sync.

type Spec = string; // e.g. 'W', 'V*', 'L(W)', 'Wi'
const ROLE: Record<string, Role> = {
  W: 'werewolf',
  V: 'villager',
  Wi: 'witch',
  H: 'hunter',
  J: 'joker',
  Ha: 'harlot',
  Je: 'jesus',
};
const TEAM: Record<Role, Team> = {
  werewolf: 'wolves',
  joker: 'neutral',
  villager: 'village',
  witch: 'village',
  hunter: 'village',
  seer: 'village',
  armor: 'village',
  guard: 'village',
  harlot: 'village',
  jesus: 'village',
};

const play = (
  alive: Spec[],
  opts: {
    potions?: 'both' | 'poison' | 'none';
    phase?: Room['phase'];
    voted?: boolean;
    step?: Room['phaseStep'];
    succession?: boolean;
    /** A dead Jesus who returns in this many days (1 = next morning). */
    jesusIn?: number;
  } = {}
) => {
  const players: Record<string, Player> = {};
  const lovers: string[] = [];
  let mayorId: string | null = null;
  alive.forEach((spec, i) => {
    const id = `p${i}`;
    const lover = spec.startsWith('L(');
    const code = spec
      .replace(/^L\(|\)$/g, '')
      .replace('*', '')
      .replace(')', '');
    const role = ROLE[code];
    if (lover) lovers.push(id);
    if (spec.includes('*')) mayorId = id;
    players[id] = {
      id,
      name: id,
      role,
      team: TEAM[role],
      alive: true,
      connected: true,
      socketId: null,
      resumeToken: 't',
      isHost: false,
      ready: false,
      seerResult: null,
    };
  });
  if (opts.jesusIn) {
    players.jesus = {
      id: 'jesus',
      name: 'jesus',
      role: 'jesus',
      team: 'village',
      alive: false,
      connected: true,
      socketId: null,
      resumeToken: 't',
      isHost: false,
      ready: false,
      seerResult: null,
    };
  }
  const potions = opts.potions ?? 'none';
  const room = {
    phase: opts.phase ?? 'day',
    // A night check defaults to after the Werewolves' attack (resolve).
    phaseStep: opts.step ?? (opts.phase === 'night' ? 'resolve' : null),
    nextNightStep: null,
    dayCount: 2,
    jesusReturnDay: opts.jesusIn ? 2 + opts.jesusIn : null,
    // Default: by day after the vote, so the night comes next.
    dayVoteResolved: opts.voted ?? true,
    players,
    lovers: lovers.length === 2 ? { aId: lovers[0], bId: lovers[1] } : null,
    mayorId,
    witchState: { healAvailable: potions === 'both', poisonAvailable: potions !== 'none' },
    awaitingMayorSelection: null,
    // A dead Mayor still has to name a successor.
    mayorSelectionQueue: opts.succession ? ['deadMayor'] : [],
    hunterShotQueue: [],
    lastDayDeaths: [],
    winner: null,
    transitionTimer: null,
    phaseTimer: null,
    hunterShotTimer: null,
    mayorSelectionTimer: null,
  } as unknown as Room;
  checkWinners(room);
  if (!room.winner) return 'Continue';
  if (room.winner.coWinner) return 'Village and Lovers';
  return {
    draw: 'Draw',
    village: 'Village',
    wolves: 'Werewolves',
    lovers: 'Lovers',
    joker: 'Joker',
    neutral: 'Neutral',
  }[room.winner.team];
};

describe('docs/win-conditions.md example matrix', () => {
  test.each([
    [1, [], {}, 'Draw'],
    [2, ['W', 'V'], {}, 'Werewolves'],
    [3, ['W', 'Wi'], { potions: 'both' }, 'Village'],
    [4, ['W', 'Wi'], { potions: 'both', phase: 'night' }, 'Continue'],
    [5, ['W', 'Wi'], { potions: 'poison' }, 'Continue'],
    [6, ['W', 'H'], {}, 'Draw'],
    [7, ['W', 'V', 'V'], {}, 'Continue'],
    [8, ['W', 'W', 'V', 'V'], {}, 'Werewolves'],
    [9, ['W', 'W', 'V', 'H'], {}, 'Continue'],
    [10, ['W', 'W', 'V', 'Wi'], { potions: 'both' }, 'Continue'],
    [11, ['W', 'W', 'V', 'V*'], {}, 'Continue'],
    [12, ['W', 'W', 'V', 'J*'], {}, 'Werewolves'],
    [13, ['W*', 'W', 'V', 'V'], {}, 'Werewolves'],
    [14, ['W', 'W', 'W', 'V', 'V'], {}, 'Werewolves'],
    [15, ['V', 'V'], {}, 'Village'],
    [16, ['L(W)', 'L(V)'], {}, 'Lovers'],
    [17, ['L(W)', 'L(V)', 'V'], {}, 'Lovers'],
    [18, ['L(W)', 'L(V)', 'W'], {}, 'Lovers'],
    [19, ['L(W)', 'L(V)', 'V', 'V'], {}, 'Continue'],
    [20, ['L(W)', 'L(V)', 'W', 'V'], {}, 'Continue'],
    [21, ['L(W)', 'L(V)', 'W', 'W'], {}, 'Werewolves'],
    [22, ['L(W)', 'L(V*)', 'W', 'W'], {}, 'Continue'],
    [23, ['L(J)', 'L(V)', 'V', 'V'], {}, 'Village and Lovers'],
    [24, ['L(J)', 'L(V)', 'V'], {}, 'Lovers'],
    [25, ['L(V)', 'L(V)', 'V'], {}, 'Village'],
    [26, ['L(W)', 'L(W)', 'V'], {}, 'Werewolves'],
    [27, ['W', 'V*'], { phase: 'night' }, 'Village'],
    [28, ['W', 'V*'], { voted: false }, 'Village'],
    [29, ['W', 'V*'], {}, 'Werewolves'],
    [30, ['W', 'H'], { phase: 'night' }, 'Draw'],
    [31, ['W', 'H*'], { phase: 'night' }, 'Village'],
    [32, ['W', 'J*'], { phase: 'night' }, 'Werewolves'],
    [33, ['W', 'V*'], { phase: 'night', step: 'wolves' }, 'Werewolves'],
    [34, ['W', 'H*'], { phase: 'night', step: 'wolves' }, 'Draw'],
    [35, ['W', 'Wi'], { potions: 'both', voted: false }, 'Continue'],
    [36, ['W', 'Ha'], {}, 'Werewolves'],
    [37, ['W', 'V'], { phase: 'night', succession: true }, 'Continue'],
    [38, ['W', 'H'], { phase: 'night', succession: true }, 'Continue'],
    [39, ['W', 'J'], { phase: 'night', succession: true }, 'Werewolves'],
    [40, ['W', 'V'], { succession: true }, 'Werewolves'],
    [41, ['W', 'Je'], {}, 'Werewolves'],
    [42, ['W', 'V'], { phase: 'night', jesusIn: 1 }, 'Continue'],
    [43, ['W', 'W', 'V'], { phase: 'night', jesusIn: 1 }, 'Werewolves'],
    [44, ['W'], { phase: 'night', jesusIn: 1 }, 'Werewolves'],
    [45, [], { phase: 'night', jesusIn: 1 }, 'Village'],
    [46, ['W', 'V'], { jesusIn: 1 }, 'Continue'],
    [47, ['W', 'H'], { jesusIn: 1 }, 'Continue'],
    [48, ['W', 'W', 'V', 'V'], { jesusIn: 1 }, 'Continue'],
    [49, ['W', 'W', 'V'], { jesusIn: 1 }, 'Werewolves'],
    [50, ['W', 'V'], { jesusIn: 2 }, 'Werewolves'],
    [51, [], { jesusIn: 1 }, 'Draw'],
    [52, ['W', 'V'], { phase: 'night', step: 'wolves', jesusIn: 1 }, 'Continue'],
    [53, ['L(W)', 'L(V)', 'V'], { phase: 'night', jesusIn: 1 }, 'Continue'],
    [54, ['V'], { jesusIn: 2 }, 'Village'],
  ] as const)('row %i: %j %j -> %s', (_row, alive, opts, expected) => {
    expect(play([...alive], opts as Parameters<typeof play>[1])).toBe(expected);
  });
});
