---
title: Players removed by the host or an admin are told before they are disconnected; forms drop choices that are no longer on offer
author: Claude
date: 2026-12-23
branch: claude/awesome-edison-ubsln9
cost: { minutes: 17, tokens: 506918 }
id: l-aa8ece1f
scope: repo
status: active
src: agent
touches:
  - core/src/events.ts
  - docs/spec.md
  - docs/win-conditions.md
  - server/src/managers/deathManager.ts
  - server/src/managers/phaseManager.ts
  - server/src/managers/nightManager.ts
---

## Decided
- A removed player gets their own message before the connection is cut, goes back to the start page and can join again without a reload. Without it they kept a dead lobby view.
- Any form with a player list clears a choice once that player is no longer on offer. In a revote the list looked empty, but the old vote could still be sent and was silently rejected.
- After a popup closes and the old element is gone, the focus goes to the game itself instead of its first control. Otherwise the language switcher was highlighted for the whole night.
- The app uses the names the narrator speaks: "Leibwächter" in German, "Amor" in both languages.

## Tried and ruled out
- Reconnecting on every server-side disconnect: opening the game in a second tab also ends the first connection, and both tabs would keep taking it from each other.
- New narrator clips from the cloud session: the speech service answers 403 there. They have to be recorded locally.

## Watch out
- Two English clips do not match the rules exactly: the Seer clip promises the "true role" (only Werewolf or not is shown), the Witch clip says heal "or" poison (both are allowed in one night).
- Panels with a blurred background cover elements placed over them unless those are raised explicitly; this hid the language switcher on the desktop start page.

In the code: `kicked` in core/src/events.ts, useLiveSelection.ts and useDialogFocus.ts in ui-vue/src/composables; clips night_seer and night_witch (EN).
