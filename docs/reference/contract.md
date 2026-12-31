# Contract

## For

Driving headless Blender 5.3 scenes, spatial framing checks, physics bakes, 3D exports, and Cycles/EEVEE renders from OpenCode via Baku (`ba mcp`).

## Not for

2D charts, SVG/Vega/ECharts plots, tables, or diagrams, which belong to `charts-plugin`.

## Publishes

On each annotated `v<version>` tag on a green commit of `master`, a GitHub Release containing the packed npm tarball `we-the-rebel-alliance-baku-plugin-<version>.tgz`, `conformance.json`, and `SHA256SUMS`.

## Consumes

`@we-the-rebel-alliance/plugin-contract` v0.8.4, at commit `bb9759606653f791f691fc508b62a8b71140bd8f`, `@opencode/plugin` `2.6.7`, and upstream `anomalyco/baku` `0.7.5` (`GPL-3.0-or-later`, pinned by SHA-256 in `manifest/baku.json`).

## Run by

OpenCode `2.6.7`, installed from a GitHub Release tag (`v0.0.11` is the release for OpenCode `2.6.7`).

## Identity and accounts

Baku is account-free: it signs in to nothing, holds no credentials and has no provider account. `capabilities.accounts` is absent, `presentation.v1.json` carries no connection flow, `status` answers an empty `accounts` list, and every method is `accounts: "none"`. It is installed on the machine as a pinned local binary.
