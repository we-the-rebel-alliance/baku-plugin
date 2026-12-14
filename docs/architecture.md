# Architecture

- **Entry (`src/index.ts`):** checks `assertHost`, validates `skills/baku/SKILL.md`, parses `options`, resolves/verifies `ba` (`src/provider/`), registers `mcp.servers.baku` via `bin/mcp.mjs`, registers `status` and `report` via `plugin-contract/register`, and adds slash commands.
- **Provider (`src/provider/`):** resolves `ba`, verifies SHA-256 digests against `manifest/baku.json`, installs missing runtimes on demand (`access: "all"` or `/baku-install`), and probes `ba daemon list` / `ba session.ping --no-start`.
- **TUI (`src/tui.ts`):** minimal SolidJS dialogue reading `ReportRpc` (`baku.report`) over RPC.
- **Packaging (`scripts/build.mjs`):** bundles `src/index.ts` and `src/tui.ts` into self-contained `dist/index.js` and `dist/tui.js` with zero runtime npm dependencies.
