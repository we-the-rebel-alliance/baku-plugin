# Changelog

## Unreleased

## 0.0.2

- Fall back to a short `/tmp/baku-<hash>` `BAKU_RUNTIME_DIR` automatically when `HOME` exceeds Unix socket `sun_path` length limits (such as sandboxed `evals` runs), keeping `ba mcp`, live status probes, and `/baku-stop-daemons` aligned.
- Inherit `@we-the-rebel-alliance/plugin-contract` `v0.5.0` telemetry registration.

## 0.0.1

- Remove non-existent `mcp:session_list` from `capabilities.methods` so all 36 `ba mcp` tools match `ba 0.5.1` 1-to-1 (38 total registered tools alongside `status` and `report`).
- Use `VERSION` in the native Baku download User-Agent header.
- Switch the `.github/workflows/docs.yml` deploy job runner to `boxd-public` so GitHub Pages deploys on `master`.

## 0.0.0

Initial release of `@we-the-rebel-alliance/baku-plugin` on `plugin-contract` v0.4.3 and Baku `0.5.1`.
