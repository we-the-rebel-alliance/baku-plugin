# Testing

Set `BAKU_TEST_BIN` to the absolute path of the pinned `ba` and run `npm test` to include the native tests.
CI supplies this binary. The first test verifies both executables, starts the plugin wrapper in a disposable workspace,
checks the stateless tool list and renders a cube with CPU Cycles. A missing camera must fail cleanly and leave
the first image intact. The test shuts down its own session. The upstream task-board `status` collides with the
plugin health method and stays available through `ba status` on the CLI.

The second test reads the rigid-body example from the shipped skill, checks it against `tools/list` and runs it
through the wrapper. It samples a falling sphere before, during and after contact with a static floor, then clears
the Bullet cache. Both tests run with the GPU disabled.

The third test unpacks the packed tarball and starts its `bin/mcp.mjs` with two disposable session names. It checks
the legacy configured session before and after a restart, then checks the stateless per-call sessions across a restart,
renders a tiny fixture, decodes the PNG independently for format and dimensions, compares the output inventory before
and after the render, and verifies session and daemon cleanup.

- **Unit suite (`npm test`):** checks the presentation sidecar with `scripts/check-presentation.mjs`, then runs Vitest tests covering manifest, options, native pin parsing, binary resolution, MCP server registration/conflict adoption, handlers, commands, TUI view, redaction, brand guard, NOTICE, and repository style.
- **Pack suite (`npm run test:pack`):** Bun tests packing the tarball, verifying contents, executable permissions on `bin/mcp.mjs`, zero runtime deps, and self-contained bundles.
- **Host suite (`npm run test:host`):** Bun tests running inside the embedded OpenCode `2.6.7` SDK host against a synthetic `ba` double (`test/fixtures/fake-baku.mjs`), checking every declared method against `test/fixtures/live-tools.json`, the access rules, account-free setup, the skill and the commands.
- **Synthetic MCP suite (`test/unit/synthetic-mcp.test.ts`):** drives `bin/mcp.mjs` against the synthetic Baku MCP world (sessions, scoped asset and output paths, read/write/export/delete/admin effects, unknown tools, cancellation, rollback and render failures) without Blender, a real binary, network or a host workspace.
- **Contract gate (`npm run conformance`):** T0, T1 with the trusted synthetic provider fixture, docs check, forbidden scan, package rules, and bundle check.
- **Repository standards (the `repo-check` CI job):** README sections and managed header, `AGENTS.md` baseline, CODEOWNERS, workflow pins and runners, and house style.
