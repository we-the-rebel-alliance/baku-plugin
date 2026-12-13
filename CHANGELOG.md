# Changelog

## Unreleased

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
