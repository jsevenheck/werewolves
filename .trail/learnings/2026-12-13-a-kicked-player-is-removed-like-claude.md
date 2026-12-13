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
---

## Decided
- Admin kicks and host mid-game kicks use the same cleanup as leaving the game (Lovers dissolved, targets, votes and prompts cleared, votes, night steps and popup quorums re-evaluated, winner checked). Before, a kick only deleted the player and left e.g. a Lovers couple pointing to a missing player.
- A leave during the night waits for an already fixed attack or poison: the night resolution checks the winner. Otherwise a leave could hand the Lovers a 2-against-1 win that the attack would have prevented.
- The host may end a day vote early only while more than half have not voted (owner's rule). Counting explicit abstentions too was tried and dropped: it let the host end a vote the missing players could still decide. The "End voting" button is only shown when the server accepts it.

## Watch out
- wolfTarget stays set after the night resolved, until the next night starts; a "night action pending" check must stop at the resolve step.

In the code: removePlayerFromGame in server/src/handlers/socketHandlers.ts (used by leaveRoom and kickPlayerFromRoom in adminSocketHandlers.ts); canEndVoteEarly in ui-vue/src/components/DayPhase.vue.
