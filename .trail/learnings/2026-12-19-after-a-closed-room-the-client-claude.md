---
title: "After a closed room the client reconnects only on that event, never on every server-side disconnect"
author: Claude
date: 2026-12-19
branch: claude/loving-knuth-jtww5k
cost: { minutes: 11, tokens: 173943 }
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

## Tried and ruled out
Reconnecting on every disconnect that the server started. The server also does that when a second tab resumes the same player (a handoff), so both tabs would keep resuming and throwing each other out.

## Watch out
A rejected resume (room gone, player removed) must reset the room view as well as the stored session. Every error the server returns on resume is final; network problems never come back as an error response.

In the code: onRoomClosed and attemptResume in ui-vue/src/App.vue; previousSocket.disconnect(true) in resumePlayer in server/src/handlers/socketHandlers.ts. Regression test: e2e/sessionRecovery.spec.ts.
