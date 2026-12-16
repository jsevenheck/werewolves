---
title: "When nobody is left alive the game ends in a draw at once, even if a Hunter or Mayor just died"
author: Claude
date: 2026-12-11
branch: claude/eloquent-gates-4qmxww
cost: { minutes: 75, tokens: 955569 }
id: l-a6acdf5d
scope: repo
status: active
src: agent
touches:
  - "__tests__/deathManager.test.ts"
  - "__tests__/edgeCases.test.ts"
  - server/src/managers/deathManager.ts
  - ui-vue/src/assets/audio/de/night_wolves.mp3
  - ui-vue/src/assets/audio/en/ended_joker.mp3
  - ui-vue/src/assets/audio/en/ended_lovers.mp3
  - ui-vue/src/assets/audio/en/hunter.mp3
  - ui-vue/src/assets/audio/en/night_harlot.mp3
  - ui-vue/src/i18n/messages/de.ts
  - ui-vue/src/i18n/messages/en.ts
---

## Decided
- If a death chain (poison, Lovers' heartbreak, Hunter shot) leaves nobody alive, the draw is decided right away. Before, a dead Hunter or Mayor still got a 60s prompt with no possible target, and the draw only came after the timeout.
- "The village never wins while a Werewolf lives" is NOT a valid invariant here: the Witch with both potions against one Werewolf before a night is a village win (owner's rule). Winner invariant tests must allow exactly that exception.
- Owner's call: when the Mayor dies and the game is already decided (e.g. the Mayor was the last Werewolf), the game ends at once instead of first asking the dead Mayor for a successor (up to 60s). The succession still runs when a Werewolf parity is open, because a living village Mayor is counterplay there.
- The dying Mayor's popup shows a countdown like the Hunter's.
- A new narrator cue stops the running clip. Where an instruction must be heard in full, the server waits long enough instead: the post-Mayor transition is 7s for the ~6s "close your eyes", and early Lovers confirmations still wait until ~10s after Amor's choice for the ~9s Lovers instruction.
- A tab switch (socket handoff) is not a leave: the old socket is only unindexed and closed, so popup quorums are not evaluated in between.
- Owner's rules for Lovers (extends the earlier "last two alive" rule): a mixed couple wins as soon as it outnumbers everyone else, i.e. 2 against 1, also against a free Werewolf. With two or more others alive the game goes on (the village can still vote the Werewolf Lover out).
- The Werewolf Lover still wakes and votes with the pack (the other Werewolves do not know about the love); Werewolves can never target a Werewolf. The Werewolf Lover is not counted in the pack, so the pack wins only when it outnumbers the couple plus everyone else.
- A mixed couple without a Werewolf (in practice Joker + village) that survives when all Werewolves are dead wins together with the village (shared win, Winner.coWinner = 'lovers', shown as "Village and Lovers"). A same-team couple just wins with its team.
- Owner's rule: on a tied day vote the Mayor's vote counts double and decides: if the Mayor voted for one of the tied players, that player is eliminated even without a simple majority (2-2-2 + Mayor = 3-2-2). Otherwise (no Mayor, or Mayor voted outside the tie) the tied players go to a revote with the same rule; a second tie is random. This holds whatever the Mayor's role.
- At Werewolf parity a living Mayor is counterplay unless they belong to the pack or are the Joker (the Joker wants to be voted out). A Mayor in a mixed couple counts, also the Werewolf Lover: the Mayor can break the tie for the couple.
- A mixed couple against an equal number of free Werewolves without counterplay: the Werewolves win (parity rule).

## Watch out
- Unit-test rooms that contain only the dying Hunter (or the Hunter and their Lover) now end in a draw instead of opening a Hunter prompt. Give such fixtures one surviving player when the test is about the prompt.
- Narrator loudness: measure with ffmpeg's ebur128 filter (peak=true); the target is -18 LUFS +-1 and true peak <= -1.5 dBTP. Five clips that were believed normalized measured -19.1 to -19.6; two-pass loudnorm with linear=true fixed them without changing their length.
- E2E in the cloud container: the pinned Playwright browser is missing; use a local, uncommitted config with launchOptions.executablePath set to the preinstalled Chromium. The invite-link spec fails intermittently there and passes on rerun.

In the code: resolveDeaths in server/src/managers/deathManager.ts (alive check before the Hunter/Mayor pending check); __tests__/edgeCases.test.ts ("survivor" players); __tests__/deathManager.test.ts ("stays consistent with Lovers in every combination").
- In test mode (E2E_TESTS=1) roles are dealt the same way every game and the test helper's Amor always picks the first two listed players, so repeated full games follow the same path. Use the unit-level winner combination test for role variety, not repeated browser games.
- The helper that advances to the day returns at once while the day's night report is still visible, so a loop of "advance, vote" never leaves day 1. After voting, handle the Hunter shot / Mayor succession and click "Proceed to Night" yourself, then wait for the night report to disappear.
- Full-page screenshots make fixed-position popups look broken (the backdrop only covers the first screen height). Judge popups from viewport screenshots.
- Text-based i18n checks must run statically (every key used in code exists in en and de): the E2E helpers locate elements by English text, so a German browser run does not work with them.

In the code: e2e/helpers.ts (advanceToDay, submitHunterShot, findMayorPromptPage, submitMayorSelection); a throwaway soak spec with a local Playwright config whose launchOptions.executablePath points at the preinstalled Chromium.
- The winner check counts a pending succession as village counterplay. That is what keeps the parity case open; do not drop that condition when touching the winner check.
- Test rooms for the succession need a living Werewolf that is outnumbered; a room without Werewolves now ends with a village win instead of starting the succession.

In the code: startNextMayorSelection in server/src/managers/mayorManager.ts (checkWinners before the prompt); hasPendingMayorSelection in checkWinners (deathManager.ts); mayorSelectionEndsAt in core/src/types.ts, sanitizeRoom and MayorSelectionOverlay.vue.
- When you add or re-record a clip, compare its length with the server delay before the next cue (core constants and tryFinishLoversReveal). Measured: DE night 5.8s, postArmor 8.9s, roleReveal 7.8s.
- Remaining, accepted cut-offs: Hunter / Mayor succession clips at night (~7s DE) and the end of night_wolves (~9s DE) if players act within a few seconds; the end of roleReveal when everyone confirmed quickly without a Mayor.

In the code: POST_MAYOR_DELAY_MS in core/src/constants.ts; tryFinishLoversReveal in server/src/managers/phaseManager.ts; resumePlayer in server/src/handlers/socketHandlers.ts; resyncPrompts in ui-vue/src/stores/game.ts.
- The German ended_lovers clip says "only the Lovers are left", which is wrong for the 2-against-1 win; it needs a new recording (TTS is blocked from the cloud container).

In the code: checkWinners in server/src/managers/deathManager.ts; Winner.coWinner in core/src/types.ts; winnerName in ui-vue/src/composables/useGameI18n.ts.

## Tried and ruled out
- A general play-after-current queue in the narrator: it would make cues lag behind the real game state (an independent review advised against it too).
- Keeping the simple-majority requirement after the Mayor's doubled vote: it made 2-2-2 + Mayor a lost day, which defeats the Mayor's purpose.
- Dropping the revote when nobody broke the tie: the owner wants the revote kept.

In the code: tryResolveDayVote in server/src/managers/voteManager.ts (mayorDoubled skips the majority check); counterMayorAlive in checkWinners (deathManager.ts).
