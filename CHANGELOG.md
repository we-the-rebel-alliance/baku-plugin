# Changelog

## [0.0.12] - 2026-12-31

- Correct the skill and guides for the input schemas that Baku 0.7.5 lists over MCP. Show how to bake rigid bodies
  directly and when to use the full Psychoscript commands for solver, render and image options.
- Exercise the shipped rigid-body example through the verified MCP wrapper. Check the motion of a falling sphere,
  its final height on the floor and cache removal with the CPU Bullet solver.

## [0.0.11] - 2026-12-31

- Keep actionable binary and registration errors visible on untested hosts. Direct unexpected authentication
  challenges to local diagnostics. Baku has no sign-in.
- Verify the live stateless tool list, CPU Cycles output and failed-render cleanup with Baku 0.7.5 in CI.
  Update the plugin contract to v0.8.4.

## [0.0.10] - 2026-12-30

- **Documentation unification:** aligns `README.md` to the canonical ten-section layout, moves generated capabilities and
  errors to their own sections before Development, pins the install example to `#v0.0.10`, refreshes version references in
  the docs, and confirms the README, docs and skills describe allow-by-default permissions under `options.access: "all"`
  alongside `ask-changes` and `read-only` with no stale beta copy.
- **CI:** pins `reusable-plugin-ci.yml` to `b05dc2ef3d171ecce412b4bae157f82f879744ac` while keeping
  `reusable-plugin-release.yml` at `676c58ee37ae4d3661ffca68150f37bfe84adabc`.
- **Release:** bumps `package.json`, `package-lock.json`, `fixtures/conformance.json`, `dist/` and tests to `0.0.10`.

## [0.0.9] - 2026-12-30

- **Release:** bumps to `0.0.9` and pins `reusable-plugin-release.yml` to `676c58ee37ae4d3661ffca68150f37bfe84adabc`, which supports the caller's `contents: write` permission. The `v0.0.8` tag stays in place and could not start because the previous pin required `actions: read`.

## [0.0.8] - 2026-12-30

- **Contract:** upgrades `@we-the-rebel-alliance/plugin-contract` to `v0.8.3`, at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`, and rebuilds `dist/`.
- **Release:** moves to the plain `0.0.8` version and `v0.0.8` tag, removes the legacy `beta-v*` trigger from the release workflow, and updates `reusable-plugin-release.yml` to `b05dc2ef3d171ecce412b4bae157f82f879744ac`.
- **Permissions:** follows the allow-by-default policy: under `access: "all"` every non-denied method is allowed and user OpenCode rules always apply, `ask-changes` prompts for mutating methods, and `read-only` denies mutating methods. `effect: "deny"` still denies at every level.
- **Audit:** confirms the plugin stays a local-machine MCP pass-through with no sources or actions; all 41 `ba mcp` tools are classified in `capabilities.methods` and no provider-backed snapshot source or preview-then-commit action is genuinely supported.

## 0.0.0-beta.5 (2026-12-28)

- **Quiet skill surface when Baku is not installed:** gates the `baku` skill behind `createQuietSurface` based on local `ba` binary detection (or an adopted local `mcp.servers.baku` entry). When nothing is installed locally, plugin setup makes no network calls, registers no `baku` skill or MCP tools, and keeps `baku_status`, `baku_report`, RPC `status`/`report`, and the `/baku-*` slash commands usable. Running `/baku-install` activates the `baku` skill cleanly after verification.
- **Tighter namespace summary:** trims `capabilities.plugin.summary` to a single short line (139 characters, down from 282) without directing agents to load an unregistered skill.
- Stays on `plugin-contract` `v0.0.0-beta.7` (`3a916c63e9f3696ad9be5793f2ce54d6eda71444`).

## 0.0.0-beta.4 (2026-12-28)

- **Contract:** updates `plugin-contract` to `v0.0.0-beta.7` (`3a916c63e9f3696ad9be5793f2ce54d6eda71444`) and rebuilds `dist/index.js`.

## 0.0.0-beta.3 (2026-12-28)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.6, commit `c8fbd1b6d9af4bdb8459ef82f6979051c16aed23`.

## 0.0.0-beta.2 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- Add a test confirming that `options.session` is passed through plugin setup to the registered `baku` MCP start command and `report` handler.
- Update the reusable release workflow pin to `676c58ee37ae4d3661ffca68150f37bfe84adabc`.

## 0.0.0-beta.1 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- Fall back to OpenCode's built-in runtime (with `--config=/dev/null`, `--no-env-file`, and `BUN_BE_BUN=1` stripped before spawning `ba`) when Node is not on `PATH`; report `error` when neither runtime is available.
- `status` reports a failed MCP server with its reason and a connecting server as `the server is still connecting`.

## 0.0.0-beta (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.
- Bump the beta host baseline from exact OpenCode `2.6.6` to exact OpenCode `2.6.7`, updating `@opencode/client`, `@opencode/plugin` and `@opencode/sdk` to `2.6.7` and keeping `tested` empty.
- Upgrade `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta`, commit `06404083bb6a9f201e05c95410afefcbee0ca570`, and migrate `capabilities` to version 2 with exact OpenCode `2.6.6` support, empty `tested`, and `@opencode/client`, `@opencode/plugin` and `@opencode/sdk` `2.6.6`.
- Keep the plugin account-free: no `accounts` block, no connection sidecar, no sign-in, and an empty status account list.
- Confirm all 41 synthetic MCP tools against the manifest, with read, modifying, local export, delete and admin classes; add deterministic synthetic MCP coverage for sessions, asset and output path scopes, unknown tools, cancellation, render failure, rollback and no host-workspace writes.
- Mark export, delete, admin and non-local write methods `effect: "ask"`; with `plugin.localMachine: true`, ordinary local methods follow the person's rules under `access: "all"`, ask under `ask-changes`, and are refused under `read-only`, with no automatic repeats.
- Keep `allowUntestedHost` ignored without a bypass, confine provider download cancellation, refresh skills, generated docs, tests, presentation checks and the packed metadata for the `0.0.0-beta` release.
- Fix synthetic outcomes: local exports no longer advertise `readOnlyHint`, `session_save` refuses existing paths, `request_key` retries and conflicts are enforced, `run_scripts` controls embedded file scripts, uncertain responses after dispatch are modelled, and the original pinned real Baku 0.7.5 catalogue parity test runs against its recorded fixture without a binary.
- Update `README.md` and `docs/reference/contract.md` for the new contract pin.
- Tighten tool, namespace and skill descriptions, remove dead diagnostic fields and fixture helpers, correct workspace path examples and documentation drift, and refresh generated bundles and fixtures.

## 0.0.7 (2026-12-20)

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## 0.0.6 (2026-12-19)

- Upgrade upstream Baku pin to `0.7.5` across `darwin-arm64`, `linux-x64-gnu`, and `win32-x64` (`manifest/baku.json` and `src/constants.ts`).
- Upgrade `@we-the-rebel-alliance/plugin-contract` to `v0.9.0` and `@opencode/client`, `@opencode/plugin`, and `@opencode/sdk` to `2.6.4`, updating `capabilities.plugin.host` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4"]`).
- Update `skills/baku/SKILL.md`, docs, `README.md`, `fixtures/conformance.json`, and unit/host tests for Baku `0.7.5` (GPU XPBD cloth, soft-body, and rigid-body bakes, V6 GPU fluids, `ba.bake.maps`, `ba.mesh` GPU/sculpt/SDF tools, `ba.spatial.{clearance,section}`, `ba.image.{stats,diff}`, `ba.texture.*`, `ba.export.glb`, `ba lint` updates, `--worker` farm pinning, and `ba edit` audio/compositor/auto-takes).

## 0.0.5 (2026-12-16)

- Upgrade upstream Baku pin to `0.7.2` across `darwin-arm64`, `linux-x64-gnu`, and `win32-x64` (`manifest/baku.json`).
- Add `mcp:asset_import` (`write`) to `capabilities.methods` (`43` registered tools total: plugin `status` and `report` plus `41` non-colliding `ba mcp` tools).
- Update `skills/baku/SKILL.md` and `skills/baku/references/{js,animation,scene}.md` for Baku `0.7.2` (`asset_import`, `post` copy/preview/log, `rollback: true`, `text` datablocks, erasable TypeScript, binary `fs`, GPU fluids, `wireframe` and `alpha` previews, custom `view`/`views`, `scene_validate` `targets`, `ba lint`, `ba edit`, `ba worker`, and default extensions).
- Require an active `running` daemon entry before marking `sessionRunning: true` in `readLiveStatus`.

## 0.0.4 (2026-12-14)

- Support OpenCode `2.5.1` (`>=2.4.5 <2.6.0`) and `@we-the-rebel-alliance/plugin-contract` `v0.6.0` (`@opencode/client`, `@opencode/plugin` and `@opencode/sdk` at `2.5.1`).
- Follow Decision 0058: British English prose (`dialogue`), a managed README header and `AGENTS.md` baseline, the organisation `reusable-plugin-ci` and `reusable-repository-check` workflows, and `Copyright (c) 2026 we-the-rebel-alliance` in `LICENSE`.

## 0.0.3

- Upgrade upstream Baku pin to `0.6.0` across `darwin-arm64`, `linux-x64-gnu`, and `win32-x64` (`manifest/baku.json`, `.zip` extraction, and `.exe` sibling verification in `bin/mcp.mjs`).
- Reconcile `capabilities.methods` to `0.6.0` stateless pooled MCP on OpenCode `2.4.5` (`42` registered tools: plugin `status` and `report` plus `40` non-colliding `ba mcp` tools, adding `mcp:session_list`, `mcp:image_save`, `mcp:task`, `mcp:put`, and `mcp:wait`, and removing legacy `mcp:ba_session_use`).
- Update `skills/baku/SKILL.md` and bundle `skills/baku/references/{js,animation,scene}.md` for pooled `session` routing, `script_run` `post` read-back/preview/checkpoint, `image_save`, extension-driven `asset_export` formats, CPU-only editing with isolated GPU renderers, and multi-agent tasks.
- Fall back to running `ba daemon list` session GPU/Blender metadata in `readLiveStatus` when the default `main` session is not active.

## 0.0.2

- Fall back to a short `/tmp/baku-<hash>` `BAKU_RUNTIME_DIR` automatically when `HOME` exceeds Unix socket `sun_path` length limits (such as sandboxed `evals` runs), keeping `ba mcp`, live status probes, and `/baku-stop-daemons` aligned.
- Inherit `@we-the-rebel-alliance/plugin-contract` `v0.5.0` telemetry registration.

## 0.0.1

- Remove non-existent `mcp:session_list` from `capabilities.methods` so all 36 `ba mcp` tools match `ba 0.5.1` 1-to-1 (38 total registered tools alongside `status` and `report`).
- Use `VERSION` in the native Baku download User-Agent header.
- Switch the `.github/workflows/docs.yml` deploy job runner to `boxd-public` so GitHub Pages deploys on `master`.

## 0.0.0

Initial release of `@we-the-rebel-alliance/baku-plugin` on `plugin-contract` v0.4.3 and Baku `0.5.1`.
