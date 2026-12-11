---
title: "Tests are typechecked against a pre-ES2022 lib, so Array.at() is not available"
author: Claude
date: 2026-12-11
branch: claude/pensive-heisenberg-toor1s
cost: { minutes: 7, tokens: 208194 }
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
