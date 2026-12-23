---
title: "After a closed room the client reconnects only on that event, never on every server-side disconnect"
author: Claude
date: 2026-12-19
branch: claude/loving-knuth-jtww5k
cost: { minutes: 25, tokens: 826007 }
id: l-0a01a539
scope: repo
status: active
src: agent
touches:
  - "__tests__/nightManager.test.ts"
  - core/src/events.ts
  - e2e/sessionRecovery.spec.ts
  - e2e/witchPotions.spec.ts
  - server/src/handlers/socketHandlers.ts
  - server/src/managers/nightManager.ts
  - ui-vue/src/App.vue
  - ui-vue/src/assets/styles.css
  - ui-vue/src/components/Lobby.vue
  - ui-vue/src/components/NightPhase.vue
---

## Decided
When the host closes the session, the server sends "room closed" and then disconnects the socket. socket.io does not reconnect a disconnect that the server started, so the landing page was dead until a reload. The client now reconnects only in the room-closed handler.
- The request only said: village role, may play again on the third day after his death. Our reading: he returns once, at the start of the third day that begins after his death (first night -> day 3, voted out day 1 -> day 4). His second death is final.
- The winner is checked during the night, before he is revived at daybreak. So after the Werewolves' attack a Jesus who returns that morning counts as alive; otherwise a parity or a draw would be declared minutes before he is back.
- If the attack is still to come before his return, he only is counterplay at parity (the attack can be averted). A Werewolf majority still wins, and a later return changes nothing.
- While waiting he does not see the private night events other dead players see, because he takes that knowledge back into the game.

## Tried and ruled out
Reconnecting on every disconnect that the server started. The server also does that when a second tab resumes the same player (a handoff), so both tabs would keep resuming and throwing each other out.
- Counting a waiting Jesus as alive all the time: ruled out while designing, it would keep lost games running for up to two days.

## Watch out
A rejected resume (room gone, player removed) must reset the room view as well as the stored session. Every error the server returns on resume is final; network problems never come back as an error response.

In the code: onRoomClosed and attemptResume in ui-vue/src/App.vue; previousSocket.disconnect(true) in resumePlayer in server/src/handlers/socketHandlers.ts. Regression test: e2e/sessionRecovery.spec.ts.
- The return day is kept after he is back; it marks "already returned once". Only a new game clears it.
- In the code: checkWinners in server/src/managers/deathManager.ts, beginDay in server/src/managers/phaseManager.ts, getWaitingJesus in server/src/utils/helpers.ts, matrix rows 41-54 in docs/win-conditions.md.
