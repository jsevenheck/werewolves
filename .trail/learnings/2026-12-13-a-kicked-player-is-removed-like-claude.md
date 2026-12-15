---
title: A kicked player is removed like one who left; ending a vote early stays limited to more than half missing
author: Claude
date: 2026-12-13
id: l-21868419
scope: repo
status: active
src: agent
touches:
  - server/src/handlers/socketHandlers.ts
  - ui-vue/src/components/DayPhase.vue
  - ui-vue/src/utils/narrator.ts
  - docs/win-conditions.md
  - server/src/managers/broadcastManager.ts
  - server/src/managers/nightManager.ts
  - server/src/managers/deathManager.ts
  - "__tests__/voteManager.test.ts"
  - server/src/managers/mayorManager.ts
  - "__tests__/handlerFlows.test.ts"
---

## Decided
- Admin kicks and host mid-game kicks use the same cleanup as leaving the game (Lovers dissolved, targets, votes and prompts cleared, votes, night steps and popup quorums re-evaluated, winner checked). Before, a kick only deleted the player and left e.g. a Lovers couple pointing to a missing player.
- A leave during the night waits for an already fixed attack or poison: the night resolution checks the winner. Otherwise a leave could hand the Lovers a 2-against-1 win that the attack would have prevented.
- The host may end a day vote early only while more than half have not voted (owner's rule). Counting explicit abstentions too was tried and dropped: it let the host end a vote the missing players could still decide. The "End voting" button is only shown when the server accepts it.
- Owner's rule, one Werewolf against one player: against the Mayor (not the Joker) the village wins if a day vote comes next, because the vote is 1-1 and the Mayor breaks the tie; with the night next the Werewolf wins. Against the Hunter it is a draw: the Werewolf kills the Hunter, who shoots it. Before, both were a Werewolf win.
- "A day vote comes next" = checked during the night, or by day before the day vote resolved (Room.dayVoteResolved false).
- broadcastRoom also sends the sanitized admin view to observers. Before, observers only got updates on admin actions (join, kick), so the "live" observer view froze on normal game progress.
- When a player leaves or is kicked, a day vote or Mayor election that is complete without them is resolved before the win check, so its outcome counts (e.g. the Joker voted out wins instead of a pack parity win).
- Werewolf votes on a removed player are deleted (the wolf chooses again); the wolf tally ignores targets that are gone.
- Owner's answer: a protection the Guard already chose stays in effect for that night when the Guard leaves or is kicked, because a fixed Werewolf attack and the poison also survive a leave; otherwise leaving 1 ms before the night resolves would change who wins.
- Owner's answer: a Mayor who leaves or is kicked, also right after the election, leaves the office empty (no succession, no new election), because a new election would need an extra phase and the game works without a Mayor.

In the code: removePlayerFromGame in server/src/handlers/socketHandlers.ts (only lastGuardedTarget is cleared for a departing Guard; mayorId is set to null).
For win rules that depend on what comes next (one Werewolf against the Mayor or the Witch), the day vote counts as done once anyone died by day: every death by day comes from the vote or its chain. Why: the host's "Proceed to Night" flag is set only after the vote's Hunter shot and Mayor succession end, so a check right after the vote read the vote as still open and gave the village a false Mayor tie-break win.
The succession guards itself: it does not start (and does not run its early win check) while any Hunter shot is awaiting. Why: a Hunter who shoots another Hunter starts that Hunter's prompt inside the death resolution, so the shot handler's "no next Hunter shot" answer did not mean "all shots done"; the succession then ended the game before the second Hunter could shoot.

## Watch out
- wolfTarget stays set after the night resolved, until the next night starts; a "night action pending" check must stop at the resolve step.

In the code: removePlayerFromGame in server/src/handlers/socketHandlers.ts (used by leaveRoom and kickPlayerFromRoom in adminSocketHandlers.ts); canEndVoteEarly in ui-vue/src/components/DayPhase.vue.
- ended_draw says nobody is alive; the Werewolf-vs-Hunter draw ends with both alive, so the narrator plays the generic `ended` clip for that reason key. A dedicated clip could replace it.

In the code: the pack.length === 1 branch of checkWinners (deathManager.ts); computeNarrationKey in ui-vue/src/utils/narrator.ts; docs/win-conditions.md rows 6 and 27-32.
- Open owner questions (not decided yet): should a Guard's protection survive when the Guard leaves before the night resolves; should a Mayor who leaves during the post-election transition be replaced before the night.

In the code: broadcastRoom in server/src/managers/broadcastManager.ts; removePlayerFromGame in server/src/handlers/socketHandlers.ts; tryFinalizeWolfVote in server/src/managers/nightManager.ts.
During the night the Werewolves' attack is still to come while the step is, or is about to be, the wolves' step; a player leaving then must not trigger the Mayor's day-vote win.

In the code: checkWinners in server/src/managers/deathManager.ts (dayVoteDone = dayVoteResolved || lastDayDeaths.length > 0; nightAttackPending = phaseStep or nextNightStep === 'wolves'); regression test in __tests__/voteManager.test.ts; matrix rows 29 and 33-35 in docs/win-conditions.md.
Tests that only call checkWinners cannot catch ordering bugs like this; game flows go through the real handlers and managers in the handler flow tests.

In the code: startNextMayorSelection in server/src/managers/mayorManager.ts (guard on awaitingHunterShot); hunterShoot in server/src/handlers/socketHandlers.ts; __tests__/handlerFlows.test.ts.

## Tried and ruled out
Setting that flag earlier, when the vote eliminates someone. Why not: the day screen and the narrator read it to show results and play the day-end clip, so prompts would change order.
Fixing only the shot handler. Why not: several paths (shot, timeout, host skip, leave) continue with the succession after a shot, and the shared start function is the one place all of them pass.
