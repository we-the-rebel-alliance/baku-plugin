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
- **Programmatic fixture suite (`test/unit/synthetic-fixture.test.ts`):** proves the trusted fixture shape against independent immutable expectations, validates exact own data descriptors and recursively frozen public contents before returning any factory result, rejects public field, identity, state, input, effect, uncertainty, extra-field, symbol, accessor and mutable-state substitutions without invoking getters, checks opt-in newer-kit `options`/`mcpStatus` and recursively frozen separate copies with descriptor-first validation of nested arrays, observes real adapters, MCP tool declarations and combined hidden substitutions through disposable clean and instrumented copies of the exact distribution, drives all 41 raw MCP positive calls with exact results and complete state transitions, and refuses malformed calls (including wrong script code, malformed camera points, extra contact-sheet view fields and partial uncloneable config updates) before any state or effect change, without Blender, a real binary, network, accounts or a model.
- **Packed fixture host suite (`test/host/synthetic-fixture.test.ts`):** packs the repository with `npm pack --ignore-scripts`, byte-checks the packed `dist/index.js`, `dist/tui.js` and `bin/mcp.mjs` (requiring only the owner executable bit in the packed entry before restoring the temporary copy's mode), then loads the extracted package in the embedded OpenCode `2.6.7` host against the local synthetic `ba` double. It checks the independent 41 MCP plus 2 plugin method classification, permission rules at every access level, the whole `status` and `report` replies, raw tool-call arguments observed by the synthetic transport before validation (including unknown/rejected calls and explicit nulls), exact refusal replies with complete persisted state and workspace inventory, all 18 read raw paths with complete replies and full independent state including jobs/config/tasks after each read, all 23 mutating raw paths with fresh decline/approval and a further declined call after each approved write proving no cached approval, exact action and wildcard resource, zero transport dispatch before a scoped decision, complete replies, full persisted and sibling state, ordered transport attempts, zero-dispatch read-only refusals for all 23 non-read paths, complete exact read-only `status` and `report` replies with full state, workspace and attempt traces unchanged after both calls, and the exact `UNCERTAIN` reply with exactly one applied effect and no retry for all 23 uncertain paths, with no model turn. The workspace proof snapshots the complete tree in a null-prototype map (including a `__proto__` directory) with `lstat` metadata, empty directories, unexpected entries and symlink targets without following links, with targeted metadata, entry and retarget mutations proving it changes. Baselines are captured before plugin registration and every host lifecycle asserts setup, live-probe and disposal CLI attempts from the synthetic double's trace, including failed CLI attempts and raw arguments recorded before validation. The shared harness root is cleaned after a standalone run of this file and by the combined host suite's final teardown.
- **Contract gate (`npm run conformance`):** T0, T1 with the trusted synthetic provider fixture, docs check, forbidden scan, package rules, and bundle check.
- **Repository standards (the `repo-check` CI job):** README sections and managed header, `AGENTS.md` baseline, CODEOWNERS, workflow pins and runners, and house style.

## The synthetic fixture

`test/conformance/synthetic-fixture.ts` builds the trusted programmatic Baku fixture through
`createFixture(factory = syntheticProviderFixture)`. Baku declares no accounts, no sources, no actions and no provider
HTTP for its two read-only plugin methods, `status` and `report`; its 41 raw MCP tools are classified in the manifest.
The fixture therefore has an empty account list, no provider fetch success (its fetch adapter fails closed), exact
positive inputs for all 41 raw tools plus both plugin methods, and explicit expected operation/account/target and
before/after state transitions for the 23 mutating raw tools. Its MCP adapter validates the server name, absence of an
account, the tool name and exact arguments before changing one independently declared state path and recording one
derived effect; malformed calls, unsupported script payloads, malformed camera points and extra contact-sheet view
fields are refused before any state or effect change, and caller arguments are never mutated. Its ask answerer requires
the declared action paired with the exact wildcard resource `["*"]`. `session_shutdown` removes the session and every
job owned by it in one complete independent transition; missing asset-library/catalog directories, forbidden prototype
keys, existing-directory save targets, and unknown session/job/snapshot IDs are refused on own entries before any
lookup or mutation.

`test/conformance/independent.ts` is a separate immutable reference table for the plugin identity, all 43 method
classifications and effects, the positive inputs, initial provider state, expected transitions, mutating flags and exact
results. `createFixture` captures the frozen public reference, invokes the supplied factory once with one argument, and
checks the returned fixture's exact own data descriptors, enumerable keys, prototype and recursively frozen values
against that reference without invoking accessors; it rejects public substitutions and accepts only the expected
optional `options`/`mcpStatus` values. Trust itself belongs to the matching module and its public verifier: a supplied
factory keeps its own module's trust identity, and copies or plain objects are not trusted. Newer-kit `options` and
controlled `mcpStatus` inputs are validated through own data descriptors recursively (including nested arrays), cloned
and frozen before the factory runs; authority options such as `access`, `accounts`, `allowUntestedHost` and `execution`
are refused.

The unit observer test copies the exact installed distribution to disposable dirs: an uninstrumented graph for separate
trust and a copy with a test-only export of its own `serializeSyntheticFixture` for the matching module's observation.
It compares retained adapters to the original `bakuFixtureFetch`, `bakuAnswerAsk` and `bakuMcpCall` identities, checks
all 41 MCP tool declarations, exercises the actual callbacks, and proves combined failures for substituted callbacks,
tools, uncertainty and ownership while the original spec stays intact. The public fixture check belongs to
`createFixture`; hidden adapter/tool observation and trust belong to the caller and matching verifier.

The fixture is direct-test evidence, not a claim that the generic contract worker ran. This repository does not run
`runConformance`, `t1`, `plugin-kit check`, `plugin-kit conformance` or the pinned generic worker in these tests; the
maintainer runs generic integration separately. The generic `T1.synthetic-fixture` check and the pinned worker's
`T1.mcp-mutations`, permission, policy and confirmation findings therefore remain for that separate integration run and
are not claimed by the direct tests above. Baku has no accounts, aliases, action plans, sources or cursors, so account
routing, plan replay and cursor persistence proofs do not apply; the unit tests still refuse every supplied account and
prove missing, doubled, wrong-account and wrong-target effects are diagnosed. The raw MCP tools are pass-through tools
of the local `ba mcp` server, not plugin methods with a durable replay journal; the host suite proves fresh host
permission decisions, declined and approved calls, exact results and dispatch attempts through the existing local
synthetic `ba` double, with no real Baku binary, Blender, GPU, network, account, browser or model. No release
qualification is claimed.
