# CLAUDE.md - Werewolves

Purpose: concise instructions for coding agents working in this repo.
Role: Senior Lead Engineer

This file is the source of truth for agent behavior in this repo.

## What Is This?

Werewolves is a moderator-free social deduction game (like Mafia). It has:

- A **Vue 3 + TypeScript** frontend (`ui-vue/`)
- A **Node.js + Express + Socket.IO** backend (`server/`)
- Shared types/events in `core/`

## Quick Start

1. Read docs/structure.md (source of truth for layout and layers).
2. Install deps: `pnpm install`
3. For code changes: `pnpm lint && pnpm run typecheck && pnpm test`
4. For end-to-end changes: `pnpm run test:e2e`
5. Run dev server: `pnpm run dev` (Vite on :5173, server on :3001)

## Docs (Source of Truth)

Keep detailed guidance in docs/ and link to it from here.

- docs/setup.md: local setup and dev workflow
- docs/structure.md: repo layout and architecture
- docs/spec.md: game rules and behavior
- docs/win-conditions.md: who wins and when (order of the checks, example matrix)
- docs/createNewRoles.md: how to add a new role
- docs/test-checklist.md: testing expectations and coverage

## Repo Map

- server/src/index.ts: server entry point (Express + Socket.IO + static)
- core/src/: shared types, events, constants (client alias @shared/\*; the server imports it by relative path)
- server/src/...
  - config/: server-only constants and role data
  - models/: Room/Player models
  - managers/: business logic (incl. adminManager for admin observers)
  - handlers/: Socket.IO handlers (thin) — game handlers + adminSocketHandlers
  - utils/: helpers (incl. adminAuth for admin token verification)
- ui-vue/src/...
  - components/: Vue phase screens, panels, overlays, AdminPage, settings/LanguageSwitcher
  - composables/: socket, narrator hooks, useGameI18n, useAdminSocket, useHostAdminKick
  - stores/: Pinia stores (game, admin)
  - utils/: helpers
- `__tests__/`: Vitest unit tests (incl. i18n + admin + death-reason contract tests)
- e2e/: Playwright specs (incl. admin token, language switch, locale handling)
- i18n/: message catalogs (ui-vue/src/i18n) — EN + DE

## Change Workflow

- Identify the affected layer(s) before editing.
- Keep handlers small; delegate logic to managers.
- If you change shared types or events, update both sides.
- Verify file paths before referencing them.
- If you add roles, rules, or phases, update docs/spec.md and docs/createNewRoles.md.
- If you change a win condition, update docs/win-conditions.md and its example test
  (`__tests__/winConditions.test.ts`).

## Linting & Formatting

Every change must pass `pnpm lint` (ESLint) and `pnpm format:check` (Prettier).
CI runs typecheck, lint, format check, build, and tests – a failure in any blocks integration.

**IMPORTANT**: After making changes, always run `pnpm format` to auto-fix formatting before committing.
CI will fail if any files have formatting issues.

| Command             | What it does                              |
| ------------------- | ----------------------------------------- |
| `pnpm lint`         | ESLint – 0 errors and 0 warnings required |
| `pnpm lint:fix`     | Auto-fix what ESLint can                  |
| `pnpm format`       | Prettier – rewrite files in place         |
| `pnpm format:check` | Prettier – dry-run, exit 1 on any diff    |

Config files at repo root:

- `eslint.config.mjs` – flat config, env-aware (server / client / tests)
- `.prettierrc` – single quotes, 100-char width, LF line endings

Environment splits in ESLint:

- **Server** (`server/`, `scripts/`) – Node globals, `require()` allowed
- **Client** (`ui-vue/`, `*.vue`) – Browser globals, Vue plugin
- **Tests** (`__tests__/`, `e2e/`) – relaxed `any` / `require` rules

## Code Rules

- TypeScript is strict: avoid any and @ts-ignore.
- No console.log in production code.
- Prefer constants over magic numbers.
- Avoid mutating inputs when practical.

## Tests

- Unit tests: `__tests__/<module>.test.ts`
- E2E tests: `e2e/*.spec.ts` (Playwright, for user workflows)
- Run unit tests: `pnpm test`
- Run E2E tests: `pnpm run test:e2e`
- First-time E2E setup: `pnpm exec playwright install`

## Key Patterns

- **Managers** contain business logic (not handlers)
- **Handlers** are thin - validate input, call managers, broadcast
- **broadcastRoom()** sanitizes room state per-player before sending
- **buildAdminRoomView()** sanitizes room state for admin observers (strips self, roles, votes, private state)
- **Socket events** defined in `core/src/events.ts` (shared contract)
- **Phase flow**: lobby → roleReveal → mayor? → armor? → night ↔ day → ended
- **Admin observers** are gated by `WEREWOLVES_ADMIN_TOKEN` (handshake `auth.adminToken`),
  are never in `room.players`, and receive only sanitized `roomUpdate` events.
  Admin events (`adminListRooms`, `adminJoinRoom`, `adminLeaveRoom`,
  `adminKickPlayer`, `hostMidGameKickPlayer`) all check `socket.data.adminToken`.
- **i18n**: server emits `LocalizedMessage { key, params }`; client translates via
  `useGameI18n`. Death reasons map through `deathReasonKey` (kept in sync by
  `__tests__/deathReasonContract.test.ts`).

## Agent Tooling

- `CLAUDE.md`: source of truth for agent behavior in this repo (this file).
- `.claude/settings.json`: local Claude tool permission policy.
- `.pi/extensions/policy.ts`: PI agent extension policy.
- Trail hooks and statusline live in `.trail/`; see [AGENTS.md](AGENTS.md) for navigation. If Claude Code still reports a missing legacy hook after pulling, restart the session and check any local or user-level Claude settings.
