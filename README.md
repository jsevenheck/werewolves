# Werewolves (Moderator-Free Mafia)

Run a multiplayer Werewolf/Mafia party game in the browser with no human moderator. Players join from their own devices and the app enforces all phases, actions, and win conditions.

## Features

- Lobby with join code and host role configuration; everyone else sees all available roles with their counts and the passive roles (On / Off) live and read-only.
- Collapsible rules section in the lobby (EN/DE): game flow, every role incl. the Mayor, and all win conditions.
- Private roles per device, werewolf team awareness, and lover linking.
- Day/night phases with voting and role actions.
- Joker instant win on day vote; Hunter shot on death; Harlot can stay home and survives wolf attacks while away (no visit to the same player two nights in a row).
- Jesus (village) returns to the game once, on the third day after his death.
- Lovers chosen by Amor share their fate; a mixed couple (different teams) wins once it outnumbers everyone else (2 against 1); a surviving couple without a Werewolf shares the village's win. Nobody left alive is a draw.
- Mayor election with tie-breaking and succession on death.
- Reconnect support and mobile-friendly UI.
- German and English UI with a language switcher on the landing page, in-game header, and admin console.
- Acting host handoff on disconnect, plus skip controls for waiting times and blocked Amor, night, Hunter and Mayor-succession steps.
- Optional global admin console (`?admin=1`, token-gated) for read-only room observation and emergency kicks in any phase; hosts can also mid-game kick from an in-game side panel.
- Automatic timeouts to prevent game stalls: 60s for hunter shots and mayor succession, 30s for the role popup at game start, the Lovers popup after Amor and the Seer's result popup.
- Automatic room cleanup (24h idle, 1h after game ends) to prevent memory leaks.
- Full TypeScript codebase with type-safe Socket.IO events and shared types.
- Vite-powered client development with hot module replacement.

## Quick Start

**Production mode:**

```bash
pnpm install
pnpm run build
pnpm start
```

Open `http://localhost:3001` (or set `PORT` for another port).

**Development mode** (with hot reload):

```bash
pnpm install
pnpm run dev
```

This runs the backend server on port 3001 and Vite dev server on port 5173 with automatic proxy configuration. Open `http://localhost:5173` for development.

## Dev workflow

- Run `pnpm run dev` from the repo root to start **both** the server and the Vite client.
- The Vite dev server serves the client on port 5173 and proxies to the server on port 3001.
- Running the server alone (e.g. `pnpm run dev:server` or `pnpm start`) is **not** equivalent to running the client dev server.

The Vue client lives in the `ui-vue/` package. You can run only the client with:

```bash
pnpm -C ui-vue dev
```

## Development

**Type checking:**

```bash
pnpm run typecheck
```

**Linting & formatting:**

```bash
pnpm lint            # ESLint check (0 errors and 0 warnings required)
pnpm lint:fix        # Auto-fix fixable issues
pnpm format          # Prettier – rewrite all files in place
pnpm format:check    # Prettier – dry-run, exit 1 on diffs
```

The ESLint flat config lives in [`eslint.config.mjs`](eslint.config.mjs). Rules are split by environment:

- **Server** (`server/`, `scripts/`) – Node.js globals, `require()` allowed.
- **Client** (`ui-vue/`, `*.vue`) – Browser globals, Vue plugin rules.
- **Tests** (`__tests__/`, `e2e/`) – relaxed `any` and `require` rules.

Prettier config is in [`.prettierrc`](.prettierrc); enforced style: single quotes, 100-char width, LF line endings.

**Build:**

```bash
pnpm run build
```

This compiles the server to `dist/server/` and builds the Vite client to `dist/client/`.

## Production build & static hosting

- The client build output goes to `dist/client/` (from Vite `outDir`).
- The server serves built assets via `express.static` pointing at the built client directory.
- Built-in narrator clips are bundled into `dist/client/assets/*.mp3` (hashed asset URLs).
- Optional runtime custom overrides can be served from `/audio` (for example `public/audio/custom/*.mp3`).

## Tests

**Unit tests:**

```bash
pnpm test
```

**End-to-end tests:**

```bash
pnpm exec playwright install
pnpm run test:e2e
```

## Workspace scripts

| Script              | What it does                                 |
| ------------------- | -------------------------------------------- |
| `pnpm dev`          | Server + Vite client together                |
| `pnpm build`        | Production build (server + client)           |
| `pnpm typecheck`    | `tsc` + `vue-tsc`                            |
| `pnpm lint`         | ESLint check                                 |
| `pnpm lint:fix`     | ESLint auto-fix                              |
| `pnpm format`       | Prettier rewrite                             |
| `pnpm format:check` | Prettier dry-run                             |
| `pnpm test`         | Vitest unit tests                            |
| `pnpm test:e2e`     | Playwright E2E (auto-starts server + client) |

## How to Play

1. Host creates a room and shares the room link from the lobby (or the 4-character code). Opening the link pre-fills the join code for a new player.
2. Host configures role counts, then starts the game (minimum 5 players required). The other players see the same list read-only.
3. Every player sees a popup with their private role and presses "Got it". The game continues once everyone confirmed (at most 30s).
4. Optional Mayor election (eyes open), then everyone closes their eyes.
5. Armor (Amor) links two Lovers; every player then gets a popup ("you are in love with X" or "you are not in love") and the first night starts once everyone confirmed (at most 30s).
6. Night/day cycles until a side wins. Full rules: `docs/spec.md`; who wins and when: `docs/win-conditions.md`.

## Narrator Audio Files

Mobile browsers require a user gesture before audio can play. If a player enables the narrator and sees "Tap to enable audio," they must tap once to unlock playback (browser autoplay policy requirement).

**Bundled Audio (Default):**

- Built-in narrator audio is bundled with the client at build time (stored in `ui-vue/src/assets/audio/`)
- Vite automatically imports and bundles the MP3 files as assets
- Works out-of-the-box without requiring separately hosted static files
- No configuration needed - audio just works
- Internal pacing states are silent: one semantic cue is played for a phase change, followed only by a distinct role-action cue when that role can act.
- German clips use one consistent native German voice. Their reviewed source text is stored in `ui-vue/src/assets/audio/scripts.de.json`.
- All clips (EN and DE) are loudness-normalized to -18 LUFS. Which clip plays when is documented in `docs/spec.md` (Narrator Audio).

Regenerate the complete German set reproducibly (requires `uv` and `ffmpeg`):

```bash
uv run tools/generate-german-narrator.py
```

**Custom Audio (Optional):**

- Custom narrator audio is read from `assetsBasePath` (default `/audio`, i.e. `ui-vue/public/audio/`)
- Custom audio files should be placed in a `custom/` subdirectory (e.g., `/audio/custom/day_1.mp3`)
- Fallback chain: locale-specific overrides (`${assetsBasePath}/<en|de>/custom/*`, `${assetsBasePath}/<en|de>/*`) → custom audio (`${assetsBasePath}/custom/*`) → default override (`${assetsBasePath}/*`) → bundled clip of the active locale → bundled English → silent
- Supports audio variants for variety (e.g., `custom/day_1.mp3`, `custom/day_2.mp3`)
- See `ui-vue/public/audio/README.md` for detailed instructions, file naming conventions, and per-file descriptions

## Admin Console

The server can expose a token-gated admin console for operators (read-only
room observation + emergency kicks in any phase). It is disabled by default.

**Local:** create a `.env` with `WEREWOLVES_ADMIN_TOKEN=your-secret` (loaded
automatically on startup), or set it inline:

```bash
WEREWOLVES_ADMIN_TOKEN=your-secret pnpm start
```

**Production (Hostinger VPS):** store the token as a GitHub Secret named
`WEREWOLVES_ADMIN_TOKEN`; the deploy workflow injects it into the container
via `docker-compose.yml`. Never commit the real token.

Open `http://localhost:3001/?admin=1` and enter the token. The token is stored
in `localStorage` and sent only in the Socket.IO handshake. See
[`docs/setup.md`](docs/setup.md) for details.

Hosts can also perform mid-game kicks from an in-game side panel; the first
mid-game kick requires the admin token to be set via the admin page once.

## Docker

The Dockerfile uses a multi-stage build to compile TypeScript and bundle the client, then creates a production image with only runtime dependencies.
BuildKit cache mounts are enabled for pnpm so repeated builds are significantly faster.

```bash
docker build -t werewolves .
docker run --rm -p 3001:3001 werewolves
```

Note: The Docker image defaults to port 3001 (see `ENV PORT=3001`). Override with `-e PORT=<port>` if needed.

### Production image (CI → GHCR → VPS)

Production does **not** build on the VPS. On every push to `main`, after tests
pass, CI builds the image and pushes it to GHCR tagged with the commit SHA
(`ghcr.io/jsevenheck/werewolves:<sha>`). The deploy workflow then injects
`IMAGE_TAG=<sha>`, so `docker-compose.yml` pulls that exact, immutable image
instead of rebuilding from source — guaranteeing each deploy ships the new code.

The GHCR package must be pullable from the VPS: either make it **public**
(Packages → werewolves → Package settings → Change visibility), or run
`docker login ghcr.io` once on the VPS with a token that has `read:packages`.

Troubleshooting:

- `ui-vue` is a pnpm workspace package (see [`pnpm-workspace.yaml`](pnpm-workspace.yaml)), so a root `pnpm install` installs its dependencies too.
- If you previously saw `Cannot find module .../ui-vue/node_modules/vue-tsc/bin/vue-tsc.js` in Docker, the Dockerfile installs workspace dependencies in the builder stage and sets `CI=true` so pnpm can run non-interactively.

## Project Docs

- Setup: `docs/setup.md`
- Data model + phase engine: `docs/spec.md`
- Win and lose conditions: `docs/win-conditions.md`
- Manual tests: `docs/test-checklist.md`
- Codebase structure: `docs/structure.md`
- Adding roles: `docs/createNewRoles.md`
