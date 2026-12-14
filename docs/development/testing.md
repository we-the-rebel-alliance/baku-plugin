# Testing

- **Unit suite (`npm test`):** Vitest tests covering manifest, options, native pin parsing, binary resolution, MCP server registration/conflict adoption, handlers, commands, TUI view, redaction, brand guard, NOTICE, docs drift, and repository style.
- **Pack suite (`npm run test:pack`):** Bun tests packing the tarball, verifying contents, executable permissions on `bin/mcp.mjs`, zero runtime deps, and self-contained bundles.
- **Host suite (`npm run test:host`):** Bun tests running inside a real OpenCode `2.5.1` host against a fake `ba` binary (`test/fixtures/fake-baku.mjs`), checking every declared method against `test/fixtures/live-tools.json`, the access rules, the skill and the commands.
- **Contract gate (`npx plugin-kit check`):** T0, T1, docs check, forbidden scan, package rules, and bundle check.
- **Repository standards (`repo-check --local`, the `repo-check` CI job):** README sections and managed header, `AGENTS.md` baseline, CODEOWNERS, workflow pins and runners, and house style.
