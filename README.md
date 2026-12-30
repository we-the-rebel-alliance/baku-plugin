# Baku plugin for OpenCode

<!-- header:start -->
<!-- header:meta {"title":"Baku Plugin","tagline_1":"Agent-first headless Blender 5.3 via Baku for OpenCode.","tagline_2":"Pooled sessions, Psychoscript, physics baking and Cycles/EEVEE renders.","strip":"41 MCP tools \u00b7 spatial queries \u00b7 physics bake \u00b7 glTF/USD export","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/baku-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/baku-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/baku-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/baku-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/baku-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
 ____        _            ____  _             _
| __ )  __ _| | ___   _  |  _ \| |_   _  __ _(_)_ __
|  _ \ / _` | |/ / | | | | |_) | | | | |/ _` | | '_ \
| |_) | (_| |   <| |_| | |  __/| | |_| | (_| | | | | |
|____/ \__,_|_|\_\\__,_| |_|   |_|\__,_|\__, |_|_| |_|
                                        |___/

   Agent-first headless Blender 5.3 via Baku for OpenCode.
   Pooled sessions, Psychoscript, physics baking and Cycles/EEVEE renders.
```

<div align="center">

**Agent-first headless Blender 5.3 via Baku for OpenCode. Pooled sessions, Psychoscript, physics baking and Cycles/EEVEE renders.**
41 MCP tools · spatial queries · physics bake · glTF/USD export

[Docs](https://we-the-rebel-alliance.github.io/baku-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/baku-plugin/security/policy)

</div>

<!-- header:end -->

Baku gives an OpenCode agent headless **Blender 5.3** through Anomaly's `ba` CLI and MCP server. It pins the upstream
Baku release by SHA-256, verifies `ba` and `ba-daemon` at startup and spawn, classifies every `ba mcp` tool under
`plugin-contract`, and adds diagnostic commands and a TUI status dialogue.

An unofficial plugin. It is not affiliated with OpenCode, Anomaly, or the Blender Foundation.

## What it does

- **Wires headless Blender 5.3 into OpenCode.** Registers `baku` over stdio (`ba mcp`) with Psychoscript (`script_run`),
  spatial queries (`camera_project`, `camera_fit`, `scene_overlaps`, `ba.spatial`), GPU mesh and sculpt tools,
  GPU physics/fluid/map baking, glTF import and glTF/USD/Alembic/OBJ/STL/FBX export, and Cycles/EEVEE rendering.
- **Pins and verifies the external binary.** `manifest/baku.json` pins upstream Baku `0.7.5` (`darwin-arm64`,
  `linux-x64-gnu`, and `win32-x64`) by archive and binary SHA-256; `bin/mcp.mjs` re-verifies both `ba` and `ba-daemon` at spawn.
- **Keeps MIT/GPL boundaries clean.** The plugin is MIT licensed and executes `ba` as a separate stdio process without
  bundling GPL binaries into git or release tarballs.
- **Applies contract access rules.** Classifies all 41 exposed `ba mcp` tools (`read`, `write`, `export`, `delete`, `admin`) so
  allow-by-default `access: "all" | "ask-changes" | "read-only"` and user OpenCode rules enforce permissions consistently across every agent.
- **Reports live diagnostics.** `status` answers the contract `STATUS_SCHEMA`; `report`, `/baku-status`, `/baku-doctor`,
  and the `/baku` TUI dialogue report binary verification, active daemons, and GPU vs CPU Cycles readiness.

## Contract

- **For:** driving headless Blender 5.3 scenes, spatial framing checks, physics bakes, 3D exports and Cycles/EEVEE renders
  from OpenCode via Baku (`ba mcp`).
- **Not for:** 2D charts, SVG/Vega/ECharts plots, tables or diagrams, which belong to `charts-plugin`.
- **Publishes:** on each annotated `v<version>` tag on a green commit of `master`, a GitHub Release containing the packed npm tarball
  `we-the-rebel-alliance-baku-plugin-<version>.tgz`, `conformance.json`, and `SHA256SUMS`.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` v0.8.3, at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`, `@opencode/plugin` `2.6.7`, and upstream
  `anomalyco/baku` `0.7.5` (`GPL-3.0-or-later`, pinned by SHA-256 in `manifest/baku.json`).
- **Run by:** OpenCode `2.6.7`, installed from a GitHub Release tag (`v0.0.8` is the release for OpenCode `2.6.7`).

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.8.3/docs/reference/presentation.md).
This plugin declares no separate account flow. Check service and local prerequisites before showing it as ready.

## Highlights

- Warm per-session Blender 5.3 daemons with transactional Psychoscript rollback and in-memory snapshots.
- Verified `ba` + `ba-daemon` SHA-256 pin at plugin setup and MCP launch, or reuse of an already-installed matching `ba`.
- Clean on-demand installation via `/baku-install`; keeps the `baku` skill and MCP tools unregistered until `ba` is present locally.
- Honest GPU vs CPU Cycles diagnostics in `/baku-doctor` and `/baku-status`.
- Zero accounts, zero runtime npm dependencies, self-contained `dist/index.js` and `dist/tui.js`.

## 30-second start

```sh
opencode plugin add github:we-the-rebel-alliance/baku-plugin#v0.0.8
opencode
```

Run `/baku-status` to inspect your setup. Node is not needed: the plugin uses Node on `PATH` when available, and otherwise starts its MCP wrapper with OpenCode's own runtime. Setup checks locally for a matching `ba` `0.7.5` binary (or `options.path` / `BAKU_BIN`) without downloading over the network; when none is present, the plugin stays quiet until you run `/baku-install`.

## Documentation

- **Getting started:** [installation](docs/getting-started/installation.md) and [quick start](docs/getting-started/quick-start.md)
- **Guides:** [scenes and scripts](docs/guides/scenes-and-scripts.md) and [rendering and exports](docs/guides/rendering-and-exports.md)
- **Reference:** [contract](docs/reference/contract.md), [capabilities](docs/capabilities.md),
  [configuration](docs/configuration.md), [access](docs/reference/access.md), [commands](docs/reference/commands.md),
  [errors](docs/reference/errors.md), [security](docs/security.md), [accounts](docs/accounts.md), and
  [automations](docs/automations.md)
- **Development:** [architecture](docs/architecture.md), [testing](docs/development/testing.md),
  [CI](docs/development/ci.md), and [release](docs/development/release.md)

## Development

Node 24 and Bun `1.4.4+` for host and pack tests:

```sh
npm ci --ignore-scripts
npm run check
```

Build the documentation site strictly with self-hosted fonts:

```sh
python3 -m venv .venv
.venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## Release

An annotated tag `v<version>` on a green commit of `master` starts `release.yml`. It builds the conformance report from
committed `dist/`, packs the tarball, computes `SHA256SUMS`, and creates the GitHub Release.

## Licence

MIT for this plugin package; see [LICENSE](LICENSE) and [NOTICE](NOTICE). Upstream Baku is `GPL-3.0-or-later` and is
not bundled.

## Reference

### Capabilities

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `report` | read | none | none |
| `mcp:ba_describe` | read | none | none |
| `mcp:session_list` | read | none | none |
| `mcp:session_ping` | read | none | none |
| `mcp:session_info` | read | none | none |
| `mcp:session_open` | write | none | none |
| `mcp:session_reset` | write | none | none |
| `mcp:session_save` | write | none | none |
| `mcp:session_shutdown` | delete | none | none |
| `mcp:scene_inspect` | read | none | none |
| `mcp:scene_object_inspect` | read | none | none |
| `mcp:scene_overlaps` | read | none | none |
| `mcp:scene_validate` | read | none | none |
| `mcp:camera_project` | read | none | none |
| `mcp:camera_fit` | write | none | none |
| `mcp:mesh_bmesh_ops` | write | none | none |
| `mcp:snapshot_save` | write | none | none |
| `mcp:snapshot_restore` | write | none | none |
| `mcp:snapshot_diff` | read | none | none |
| `mcp:script_run` | admin | none | none |
| `mcp:render_frame` | export | none | none |
| `mcp:render_contact_sheet` | export | none | none |
| `mcp:render_sequence` | export | none | none |
| `mcp:bake_physics` | write | none | none |
| `mcp:bake_clear` | delete | none | none |
| `mcp:asset_library` | read | none | none |
| `mcp:asset_load` | write | none | none |
| `mcp:asset_catalog` | write | none | none |
| `mcp:asset_export` | export | none | none |
| `mcp:asset_import` | write | none | none |
| `mcp:image_save` | export | none | none |
| `mcp:schema_search` | read | none | none |
| `mcp:schema_describe` | read | none | none |
| `mcp:config_get` | read | none | none |
| `mcp:config_set` | write | none | none |
| `mcp:job_list` | read | none | none |
| `mcp:job_status` | read | none | none |
| `mcp:job_wait` | read | none | none |
| `mcp:job_cancel` | write | none | none |
| `mcp:task` | write | none | none |
| `mcp:put` | write | none | none |
| `mcp:wait` | read | none | none |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|

### Actions

None.

### Bus events

None.
<!-- /generated:capabilities -->

### Errors

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
| `SERVER_NOT_REGISTERED` | the baku MCP server could not be registered; restart OpenCode, shown in status |
| `BINARY_MISSING` | the pinned ba binary is not installed; run /baku-install or set path, shown in status |
| `BINARY_UNVERIFIED` | the ba or ba-daemon binary does not match its pinned SHA-256 or mode, shown in status |
| `UNSUPPORTED_PLATFORM` | this platform has no pinned Baku release; set path to your own ba binary, shown in status |
| `SYSTEM_LIBS_MISSING` | system X11/OpenGL libraries or zstd required by Baku are missing on Linux, shown in status |
| `DAEMON_UNAVAILABLE` | a running Baku daemon did not answer; check /baku-doctor, shown in status |
| `STATUS_UNAVAILABLE` | the Baku diagnostic report could not be read; restart OpenCode, shown in status |
| `INSTALL_FAILED` | downloading or unpacking the pinned Baku runtime failed, shown in status |
<!-- /generated:errors -->
