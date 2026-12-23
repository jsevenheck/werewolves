# Win and Lose Conditions

Single source of truth for **who wins and when**. The game flow that leads
there (phases, votes, night steps) is in [spec.md](spec.md); this file only
covers the decision itself.

- Implementation: `checkWinners` in `server/src/managers/deathManager.ts`
  (Joker: `resolveDayKill` in `server/src/managers/voteManager.ts`).
- Every row of the [example matrix](#example-matrix) is covered by
  `__tests__/winConditions.test.ts`; keep both in sync.
- Player-facing summary: the lobby rules (`rules.win.*` in
  `ui-vue/src/i18n/messages/{en,de}.ts`).

## Terms

| Term             | Meaning                                                                                                                                                                                                                       |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Alive**        | All living players, plus a dead Jesus who returns the same morning (see [Jesus on his way back](#jesus-on-his-way-back)). Players who left or were kicked are removed and do not count.                                       |
| **Mixed couple** | Both Lovers alive and on different teams (village / wolves / neutral), e.g. Werewolf + Villager or Joker + anyone. A same-team couple is not mixed.                                                                           |
| **Pack**         | Living Werewolves, **without** a Werewolf in a mixed couple. That Werewolf still wakes and votes with the pack at night (the pack does not know about the love), but it plays for the couple and does not count for the pack. |
| **Others**       | Alive minus pack (this includes the whole mixed couple).                                                                                                                                                                      |
| **Parity**       | pack = others. **Majority**: pack > others.                                                                                                                                                                                   |

## Order of the checks

`checkWinners` goes through these steps in order; the first that applies
decides. "Continue" means nobody has won yet.

| #   | Condition                                                                                                            | Result                                                 |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 1   | Nobody is alive                                                                                                      | **Draw**                                               |
| 2   | Mixed couple alive and at most one other player alive (2 against 1, the third may be anyone, also a free Werewolf)   | **Lovers**                                             |
| 3   | No Werewolf alive (also no Werewolf Lover) and a mixed couple alive                                                  | **Village and Lovers** (shared win)                    |
| 4   | No Werewolf alive                                                                                                    | **Village**                                            |
| 5   | Pack is empty (only a Werewolf Lover is left)                                                                        | Continue: the village must vote the Werewolf Lover out |
| 6   | Pack > others                                                                                                        | **Werewolves**                                         |
| 7   | Pack < others                                                                                                        | Continue                                               |
| 8   | Parity with **one** Werewolf: see [One Werewolf against one player](#one-werewolf-against-one-player)                | **Village**, **Draw**, continue or **Werewolves**      |
| 9   | Parity with **two or more** Werewolves and village counterplay (see [Counterplay at parity](#counterplay-at-parity)) | Continue                                               |
| 10  | Parity with two or more Werewolves, no counterplay                                                                   | **Werewolves**                                         |

The **Joker** is decided outside this list: when the village votes the Joker
out, the Joker wins at once, before any death of that vote (incl. a Lover's
heartbreak) is resolved and before any Hunter or Mayor prompt opens.

A same-team couple has no win of its own: two Villagers win with the village,
two Werewolves with the pack (they both count for the pack).

### One Werewolf against one player

With pack = 1 and others = 1 exactly two players are alive. The rows are checked
from top to bottom; the first that applies decides. "A day vote comes next"
means the check runs during the night after the Werewolves' attack (from the
Seer's step on), or by day before the day vote resolved. Otherwise the
Werewolves' attack comes next: by day after the vote (also while a Hunter shot
or Mayor succession caused by the vote is still open), and during a night before
the Werewolves chose their victim (e.g. someone leaves while they vote).

| The other player                                                                | Situation                                        | Result                                                          |
| ------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------- |
| Mayor (not the Joker), any role                                                 | a day vote comes next                            | **Village**: the vote is 1-1 and the Mayor breaks the tie       |
| anyone but the Joker, while a dead Mayor's successor is still to come           | a day vote comes next                            | Continue: the successor (possibly this player) decides the vote |
| Witch with heal + poison                                                        | the night comes next (checked outside the night) | **Village**: she heals herself and poisons the Werewolf         |
| Witch with heal + poison                                                        | otherwise (night, or day before the vote)        | Continue (the vote or the poison can still decide)              |
| Witch with poison only                                                          | any                                              | Continue (if both die it is a draw)                             |
| anyone, while a dead Jesus returns the next morning                             | the night comes first                            | Continue (see [Jesus on his way back](#jesus-on-his-way-back))  |
| Hunter                                                                          | any                                              | **Draw**: the Werewolf kills the Hunter, who shoots it          |
| anyone else (incl. Witch without poison, Mayor before an attack, Joker, Harlot) | any                                              | **Werewolves**                                                  |

### Jesus on his way back

Jesus belongs to the village; alive he counts like a Villager, and he wins with
the village even while dead. After his first death he returns once, at the start
of the third day. What his pending return means depends on what comes before it:

| Dead Jesus returns                                                     | Effect                                                                                                                                   |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| this morning (checked during that night, after the Werewolves' attack) | He counts as **alive** in every step. So if everybody else dies that night, the village wins instead of a draw.                          |
| the next morning, but the night's attack comes first                   | **Counterplay at parity**, also against one Werewolf: the attack can be averted (Witch, Guard, Harlot away). He does not count as alive. |
| later                                                                  | None: he counts like any dead player. The Werewolves win at parity, and if nobody is alive it is a draw.                                 |

A Werewolf majority always wins, also when Jesus would return the next morning.

The second row does not look at whether the living players can really avert the
attack. One Werewolf against a plain Villager therefore plays one more night; if
the attack succeeds, the Werewolf wins that night (row 44).

### Counterplay at parity

Only relevant with two or more Werewolves in the pack. Any one of these keeps
the game going:

| Counterplay      | Counts                                                                                                | Does not count                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Witch            | alive with **both** potions                                                                           | one potion or none; never a village win by itself             |
| Hunter           | alive                                                                                                 | dead (a pending shot is resolved before the check, see below) |
| Mayor            | alive and not in the pack and not the Joker; also a Mayor in a mixed couple, incl. the Werewolf Lover | Mayor from the pack; Joker Mayor (wants to be voted out)      |
| Mayor succession | still to come (a dead Mayor's successor is not chosen yet)                                            |                                                               |
| Jesus            | dead, returns the next morning, and the night's attack comes first                                    | dead with a later return                                      |

## When the check runs

The result can depend on the moment of the check, so these rules matter:

- **After every death chain** (deaths, Lovers' heartbreak). If nobody is alive,
  the draw comes at once.
- **Hunter shots first**: while a Hunter shot is pending the check waits; it
  runs after the shot (or its timeout / host skip). Several Hunters shoot one
  after another; a Mayor succession only starts once no Hunter shot is left,
  also when a Hunter shot another Hunter.
- **After Amor's choice**: a mixed couple that already outnumbers everyone else
  (players left during Amor's turn) wins at once.
- **Mayor succession after the check**: before a succession prompt opens, the
  game is checked. If it is already decided (e.g. the Mayor was the last
  Werewolf), it ends without a successor. Otherwise the pending succession
  counts as counterplay until it is done (with one Werewolf left only when a
  day vote comes next and the other player is not the Joker).
- **Leaving or being kicked** checks at once, except while a Hunter shot is
  pending or during a night whose attack or poison is already fixed (before the
  night resolved): then the shot / the night resolution decides first. A day
  vote or Mayor election that is complete without the removed player is
  resolved before the check (e.g. a Joker voted out wins). If nobody is left,
  it is a draw at once.
- **After every day vote**, also when nobody was eliminated (the night comes next).
- **Before every night** (the host's "Proceed to Night"), also before the first night:
  a line-up the pack already wins (e.g. 3 Werewolves vs 2 Villagers) ends at once,
  after the Mayor election and Amor's choice.
- When the game ends, every pending Hunter / Mayor prompt and timer is cleared.

## Example matrix

`W` free Werewolf, `V` Villager (or any village role without an effect here),
`Wi` Witch, `H` Hunter, `Ha` Harlot, `Je` Jesus, `J` Joker, `L(x)` a Lover with role x, `*` Mayor.
Unless noted: checked by day after the day vote (the night comes next), Witch
without potions. "During the night" means after the Werewolves' attack (a day
vote comes next).

| #   | Alive             | Note                                             | Result             | Why (step)                               |
| --- | ----------------- | ------------------------------------------------ | ------------------ | ---------------------------------------- |
| 1   | nobody            |                                                  | Draw               | 1                                        |
| 2   | W, V              |                                                  | Werewolves         | 8                                        |
| 3   | W, Wi             | Witch with both potions, day                     | Village            | 8                                        |
| 4   | W, Wi             | Witch with both potions, during the night        | Continue           | 8                                        |
| 5   | W, Wi             | Witch with poison only                           | Continue           | 8                                        |
| 6   | W, H              |                                                  | Draw               | 8 (they take each other down)            |
| 7   | W, V, V           |                                                  | Continue           | 7                                        |
| 8   | W, W, V, V        |                                                  | Werewolves         | 10                                       |
| 9   | W, W, V, H        |                                                  | Continue           | 9 (Hunter)                               |
| 10  | W, W, V, Wi       | Witch with both potions                          | Continue           | 9 (Witch)                                |
| 11  | W, W, V, V*       |                                                  | Continue           | 9 (Mayor)                                |
| 12  | W, W, V, J*       |                                                  | Werewolves         | 10 (Joker Mayor does not count)          |
| 13  | W*, W, V, V       |                                                  | Werewolves         | 10 (Mayor from the pack)                 |
| 14  | W, W, W, V, V     |                                                  | Werewolves         | 6                                        |
| 15  | V, V              |                                                  | Village            | 4                                        |
| 16  | L(W), L(V)        |                                                  | Lovers             | 2                                        |
| 17  | L(W), L(V), V     |                                                  | Lovers             | 2                                        |
| 18  | L(W), L(V), W     |                                                  | Lovers             | 2 (also against a free Werewolf)         |
| 19  | L(W), L(V), V, V  |                                                  | Continue           | 5                                        |
| 20  | L(W), L(V), W, V  |                                                  | Continue           | 7                                        |
| 21  | L(W), L(V), W, W  |                                                  | Werewolves         | 10                                       |
| 22  | L(W), L(V*), W, W |                                                  | Continue           | 9 (Mayor in the couple)                  |
| 23  | L(J), L(V), V, V  |                                                  | Village and Lovers | 3                                        |
| 24  | L(J), L(V), V     |                                                  | Lovers             | 2 (before the shared win)                |
| 25  | L(V), L(V), V     |                                                  | Village            | 4 (same-team couple)                     |
| 26  | L(W), L(W), V     |                                                  | Werewolves         | 6 (same-team couple counts for the pack) |
| 27  | W, V*             | during the night (day vote next)                 | Village            | 8 (the Mayor breaks the 1-1 vote)        |
| 28  | W, V*             | by day before the vote                           | Village            | 8                                        |
| 29  | W, V*             |                                                  | Werewolves         | 8 (the night comes next)                 |
| 30  | W, H              | during the night                                 | Draw               | 8                                        |
| 31  | W, H*             | during the night (day vote next)                 | Village            | 8 (Mayor rule first)                     |
| 32  | W, J*             | during the night                                 | Werewolves         | 8 (Joker Mayor does not count)           |
| 33  | W, V*             | night, before the Werewolves' attack             | Werewolves         | 8 (the Werewolf kills the Mayor first)   |
| 34  | W, H*             | night, before the Werewolves' attack             | Draw               | 8 (Hunter rule, the attack comes first)  |
| 35  | W, Wi             | Witch with both potions, before the vote         | Continue           | 8 (the 1-1 day vote comes first)         |
| 36  | W, Ha             |                                                  | Werewolves         | 8 (the Harlot has no counterplay)        |
| 37  | W, V              | during the night, dead Mayor's succession open   | Continue           | 8 (the successor breaks the 1-1 vote)    |
| 38  | W, H              | during the night, dead Mayor's succession open   | Continue           | 8 (succession first)                     |
| 39  | W, J              | during the night, dead Mayor's succession open   | Werewolves         | 8 (a Joker Mayor does not count)         |
| 40  | W, V              | succession open after the day vote               | Werewolves         | 8 (the night comes next)                 |
| 41  | W, Je             | Jesus alive                                      | Werewolves         | 8 (like a Villager)                      |
| 42  | W, V              | during the night, Jesus returns this morning     | Continue           | 7 (Jesus counts: 1 against 2)            |
| 43  | W, W, V           | during the night, Jesus returns this morning     | Werewolves         | 10 (2 against 2)                         |
| 44  | W                 | during the night, Jesus returns this morning     | Werewolves         | 8 (1 against 1)                          |
| 45  | nobody            | during the night, Jesus returns this morning     | Village            | 4 (Jesus counts as alive)                |
| 46  | W, V              | Jesus returns the next morning                   | Continue           | 8 (the attack can be averted)            |
| 47  | W, H              | Jesus returns the next morning                   | Continue           | 8 (after both die the village wins)      |
| 48  | W, W, V, V        | Jesus returns the next morning                   | Continue           | 9 (Jesus)                                |
| 49  | W, W, V           | Jesus returns the next morning                   | Werewolves         | 6 (majority)                             |
| 50  | W, V              | Jesus returns later                              | Werewolves         | 8                                        |
| 51  | nobody            | by day, Jesus returns the next morning           | Draw               | 1                                        |
| 52  | W, V              | night, before the attack, Jesus returns after it | Continue           | 8 (attack first)                         |
| 53  | L(W), L(V), V     | during the night, Jesus returns this morning     | Continue           | 5 (2 against 2)                          |
| 54  | V                 | Jesus dead, no Werewolf left                     | Village            | 4                                        |

## Result on screen and in the narrator

| Winner             | End screen ("Winner:") | Narrator clip                                                   |
| ------------------ | ---------------------- | --------------------------------------------------------------- |
| Village            | Village                | `ended_village`                                                 |
| Village and Lovers | Village and Lovers     | `ended_village`                                                 |
| Werewolves         | Werewolves             | `ended_wolves`                                                  |
| Lovers             | Lovers                 | `ended_lovers`                                                  |
| Joker              | Joker                  | `ended_joker`                                                   |
| Draw               | Nobody (draw)          | `ended_draw`; `ended` for Werewolf vs Hunter (both still alive) |

The reason line comes from `server.winnerReasons.*` (mapped in
`getWinnerReasonMessage`, `server/src/managers/broadcastManager.ts`); the shared
win is `Winner.coWinner = 'lovers'`.
