---
title: "Tests are typechecked against a pre-ES2022 lib, so Array.at() is not available"
author: Claude
date: 2026-12-11
branch: claude/pensive-heisenberg-toor1s
cost: { minutes: 16, tokens: 278293 }
id: l-c11ae845
scope: repo
status: active
src: agent
touches:
  - "__tests__/deathManager.test.ts"
  - "__tests__/socketHandlers.test.ts"
  - "__tests__/voteManager.test.ts"
  - docs/spec.md
  - docs/test-checklist.md
  - package.json
  - pnpm-lock.yaml
  - server/src/handlers/socketHandlers.ts
  - server/src/managers/broadcastManager.ts
  - server/src/managers/deathManager.ts
---

## Watch out
Unit tests pass under vitest but `pnpm run typecheck` fails if a test uses `Array.prototype.at()`: the root tsconfig's lib is older than ES2022 (error TS2550). Index with `arr[arr.length - 1]` instead of bumping the lib for one call.

In the code: root `tsconfig.json` (typechecks `__tests__/`), seen in `__tests__/socketHandlers.test.ts` with `room.logs.at(-1)`.
- Harlot targeted by the Werewolves while away ("not at home, survives") was researched but is NOT implemented yet; the owner still has to decide on it and on whether visiting a Werewolf kills her.

In the code: checkWinners/endGame in server/src/managers/deathManager.ts; Winner.team in core/src/types.ts also allows 'lovers' and 'draw'; the reason strings map to i18n keys in broadcastManager.getWinnerReasonMessage.

## Decided
- The owner chose these rules to match the original game. A Lover couple from different teams wins as the last two alive. A Werewolf in such a couple does not count toward the pack's majority or parity, because otherwise the pack would win at once even though the couple can vote the other Werewolf out.
- One Werewolf against the Witch: the village wins only with BOTH potions and a night coming next (outside the night phase). She must heal herself and poison the Werewolf. With poison only, the game plays on (if both die it is a draw). With heal only, the Werewolf wins. The owner first said "one potion is enough"; it is not, so this was narrowed on purpose.
- Nobody left alive is a draw. This replaces the old flag for "a Hunter shot killed the last Werewolf, so the Werewolves win".
- A Witch with both potions at parity with 2+ Werewolves is counterplay (the game continues), never a village win.

## Tried and ruled out
- Declaring the village winner whenever the Witch has both potions at parity: it awarded the village a win while 2 Werewolves were still alive.
