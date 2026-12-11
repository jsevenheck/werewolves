---
title: "When nobody is left alive the game ends in a draw at once, even if a Hunter or Mayor just died"
author: Claude
date: 2026-12-11
branch: claude/eloquent-gates-4qmxww
cost: { minutes: 23, tokens: 303217 }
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
