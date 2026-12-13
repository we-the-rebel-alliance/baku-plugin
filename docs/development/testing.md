# Testing

- **Unit suite (`npm test`):** Vitest tests covering manifest, options, native pin parsing, binary resolution, MCP server registration/conflict adoption, handlers, commands, TUI view, redaction, brand guard, NOTICE, docs drift, and repository style.
- **Pack suite (`npm run test:pack`):** Bun tests packing the tarball, verifying contents, executable permissions on `bin/mcp.mjs`, zero runtime deps, and self-contained bundles.
- **Host & parity suites (`npm run test:host`):** Bun tests running inside a real OpenCode `2.4.5` host against a fake `ba` binary (`test/fixtures/fake-baku.mjs`) and, when the pinned binary is present locally, verifying live `ba mcp` tool parity (`test/host/parity.test.ts`).
- **Contract gate (`npx plugin-kit check`):** T0, T1, docs check, forbidden scan, package rules, and bundle check.
