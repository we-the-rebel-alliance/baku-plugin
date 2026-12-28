# Architecture

- **Entry (`src/index.ts`):** checks `assertHost`, validates `skills/baku/SKILL.md`, parses `options`, resolves/verifies `ba` locally (`src/provider/`), registers `mcp.servers.baku` via `bin/mcp.mjs` when present, registers `status` and `report` via `plugin-contract/register`, gates `skills/baku/SKILL.md` behind `createQuietSurface` so absent installs stay quiet, and adds slash commands.
- **Provider (`src/provider/`):** resolves local `ba` without downloading on startup, verifies SHA-256 digests against `manifest/baku.json`, installs missing runtimes explicitly via `/baku-install`, and probes `ba daemon list` / `ba session.ping --no-start`.
- **TUI (`src/tui.ts`):** minimal SolidJS dialogue reading `ReportRpc` (`baku.report`) over RPC.
- **Packaging (`scripts/build.mjs`):** bundles `src/index.ts` and `src/tui.ts` into self-contained `dist/index.js` and `dist/tui.js` with zero runtime npm dependencies.
