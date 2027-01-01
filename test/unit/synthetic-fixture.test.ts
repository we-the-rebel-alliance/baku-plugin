import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { describe, expect, test } from "vitest"
import {
  isTrustedSyntheticFixture,
  syntheticProviderFixture,
  type SyntheticEffectInput,
  type SyntheticFetchRequest,
  type SyntheticMcpCall,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.js"
import {
  BAKU_FIXTURE_EXPECTED_EFFECTS,
  BAKU_FIXTURE_INPUTS,
  BAKU_FIXTURE_MCP_TOOLS,
  BAKU_FIXTURE_STATE,
  bakuAnswerAsk,
  bakuFixtureFetch,
  bakuMcpCall,
  bakuSyntheticFixture,
  createFixture,
} from "../conformance/synthetic-fixture.js"
import {
  EXPECTED_EFFECTS,
  EXPECTED_INPUTS,
  EXPECTED_MCP_ARGUMENTS,
  EXPECTED_MCP_TOOLS,
  EXPECTED_METHODS,
  EXPECTED_PLUGIN,
  EXPECTED_RESULTS,
  EXPECTED_STATE,
} from "../conformance/independent.js"

type Json = Record<string, unknown>

function contextFor(state: Json, effects: SyntheticEffectInput[], extra: Json = {}): SyntheticProviderContext {
  return {
    state,
    credentials: {},
    recordEffect(input) {
      effects.push(input)
    },
    ...extra,
  } as SyntheticProviderContext
}

function callFor(tool: string, args: Json = EXPECTED_MCP_ARGUMENTS[tool] as Json): SyntheticMcpCall {
  return { server: EXPECTED_PLUGIN, tool, arguments: structuredClone(args) }
}

function applyTransition(state: Json, transition: { readonly path: readonly string[]; readonly after?: unknown }): Json {
  const copy = structuredClone(state)
  let current: Json = copy
  for (const segment of transition.path.slice(0, -1)) {
    const next = current[segment]
    if (typeof next !== "object" || next === null || Array.isArray(next)) throw new Error(`missing transition parent ${segment}`)
    current = next as Json
  }
  const last = transition.path.at(-1)!
  if (Object.hasOwn(transition, "after")) current[last] = structuredClone(transition.after)
  else delete current[last]
  return copy
}

function checkEffect(actual: readonly SyntheticEffectInput[], expected: { readonly operation: string; readonly account: string; readonly target: string }): string | undefined {
  if (actual.length !== 1) return actual.length === 0 ? "missing effect" : `expected one effect, got ${actual.length}`
  const found = actual[0]!
  if (found.operation !== expected.operation) return "wrong operation"
  if ((found.account ?? "default") !== expected.account) return "wrong account"
  if (found.target !== expected.target) return "wrong target"
  return undefined
}

describe("the programmatic Baku synthetic fixture", () => {
  test("is trusted, matches the independent immutable reference and exact 41+2 classification before any injection", () => {
    const fixture = bakuSyntheticFixture
    expect(createFixture()).toEqual(fixture)
    expect(isTrustedSyntheticFixture(fixture)).toBe(true)
    expect(fixture.kind).toBe("synthetic-provider-fixture")
    expect(fixture.plugin).toBe(EXPECTED_PLUGIN)
    expect(fixture.plugin).toBe("baku")
    expect(fixture.accounts).toEqual([])
    expect(fixture.state).toEqual(EXPECTED_STATE)
    expect(fixture.inputs).toEqual(EXPECTED_INPUTS)
    expect(fixture.expectedEffects).toEqual(EXPECTED_EFFECTS)
    expect(BAKU_FIXTURE_STATE).toEqual(EXPECTED_STATE)
    expect(BAKU_FIXTURE_INPUTS).toEqual(EXPECTED_INPUTS)
    expect(BAKU_FIXTURE_EXPECTED_EFFECTS).toEqual(EXPECTED_EFFECTS)
    expect(Object.isFrozen(fixture.state)).toBe(true)
    expect(Object.isFrozen(fixture.inputs)).toBe(true)
    expect(Object.isFrozen(fixture.expectedEffects)).toBe(true)
    expect(Object.isFrozen((fixture.state as Json).sessions)).toBe(true)
    expect(Object.isFrozen(fixture.inputs["mcp:session_reset"])).toBe(true)
    expect(BAKU_FIXTURE_MCP_TOOLS).toEqual(EXPECTED_MCP_TOOLS)

    expect(Object.keys(fixture.inputs)).toHaveLength(43)
    expect(Object.keys(fixture.inputs).sort()).toEqual(Object.keys(EXPECTED_METHODS).sort())
    expect(Object.keys(fixture.expectedEffects)).toHaveLength(23)
    expect(Object.keys(fixture.expectedEffects).sort()).toEqual(
      Object.entries(EXPECTED_METHODS)
        .filter(([method, item]) => method.startsWith("mcp:") && item.class !== "read")
        .map(([method]) => method)
        .sort(),
    )
    for (const [method, item] of Object.entries(fixture.expectedEffects)) {
      expect(method, method).not.toBe("status")
      expect(method, method).not.toBe("report")
      expect(item.account).toBe("default")
      expect(item.state.path.length).toBeGreaterThan(0)
      if (Object.hasOwn(item.state, "before") && Object.hasOwn(item.state, "after")) {
        expect(item.state.before, method).not.toEqual(item.state.after)
      }
    }

    expect(Object.keys(manifest.methods).sort()).toEqual(Object.keys(EXPECTED_METHODS).sort())
    expect(Object.keys(manifest.methods)).toHaveLength(43)
    expect(Object.hasOwn(manifest, "accounts")).toBe(false)
    for (const [method, expected] of Object.entries(EXPECTED_METHODS)) {
      const actual = manifest.methods[method] as { class?: unknown; accounts?: unknown; effect?: unknown } | undefined
      expect(actual, method).toBeDefined()
      expect(actual?.class, method).toBe(expected.class)
      expect(actual?.accounts, method).toBe(expected.accounts)
      expect(actual?.effect, method).toBe(expected.effect)
    }
  })

  test("delegates trust to the injected public factory and keeps newer-kit controls opt-in", () => {
    const reference = Object.freeze(
      structuredClone({
        plugin: EXPECTED_PLUGIN,
        accounts: [],
        state: EXPECTED_STATE,
        inputs: EXPECTED_INPUTS,
        expectedEffects: EXPECTED_EFFECTS,
      }),
    )
    let captured: Json | undefined
    let capturedTools: unknown
    const injected = createFixture((spec: SyntheticProviderFixtureSpec) => {
      expect(spec.plugin).toBe(reference.plugin)
      expect(spec.accounts).toEqual(reference.accounts)
      expect(spec.state).toEqual(reference.state)
      expect(spec.inputs).toEqual(reference.inputs)
      expect(spec.expectedEffects).toEqual(reference.expectedEffects)
      expect(Object.keys(spec).sort()).toEqual(["accounts", "answerAsk", "expectedEffects", "fetch", "inputs", "mcp", "plugin", "state"])
      captured = spec as unknown as Json
      capturedTools = spec.mcp?.tools
      return syntheticProviderFixture(spec)
    })
    expect(isTrustedSyntheticFixture(injected)).toBe(true)
    expect(injected.plugin).toBe(reference.plugin)
    expect(injected.accounts).toEqual(reference.accounts)
    expect(injected.state).toEqual(reference.state)
    expect(injected.inputs).toEqual(reference.inputs)
    expect(injected.expectedEffects).toEqual(reference.expectedEffects)
    expect(captured?.plugin).toBe("baku")
    expect(capturedTools).toEqual(EXPECTED_MCP_TOOLS)

    const sentinel = { kind: "external-kit-fixture", trustedBy: "caller" } as unknown as SyntheticProviderFixture
    let sentinelSpec: Json | undefined
    const returned = createFixture((spec) => {
      sentinelSpec = spec as unknown as Json
      return sentinel
    })
    expect(returned).toBe(sentinel)
    expect(isTrustedSyntheticFixture(returned)).toBe(false)
    expect(sentinelSpec?.plugin).toBe("baku")
    expect(sentinelSpec?.expectedEffects).toEqual(EXPECTED_EFFECTS)

    const plainReturned = createFixture((spec) => ({ ...syntheticProviderFixture(spec) }) as SyntheticProviderFixture)
    expect(isTrustedSyntheticFixture(plainReturned)).toBe(false)

    const failure = new Error("factory failure must propagate")
    expect(() =>
      createFixture(() => {
        throw failure
      }),
    ).toThrow(failure)

    const options = { session: "fixture" }
    const mcpStatus = { baku: { status: "connected" as "connected" | "pending" } }
    let injectedSpec: Json | undefined
    const controlled = createFixture(
      ((spec: SyntheticProviderFixtureSpec) => {
        injectedSpec = spec as unknown as Json
        return syntheticProviderFixture(spec)
      }) as (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture,
      { options, mcpStatus },
    )
    expect(isTrustedSyntheticFixture(controlled)).toBe(true)
    expect(injectedSpec?.options).toEqual(options)
    expect(injectedSpec?.mcpStatus).toEqual(mcpStatus)
    options.session = "changed"
    mcpStatus.baku.status = "pending"
    expect((injectedSpec?.options as Json)?.session).toBe("fixture")
    expect((injectedSpec?.mcpStatus as Json)?.baku).toEqual({ status: "connected" })

    let overloadedSpec: Json | undefined
    const overloaded = createFixture({ options: { session: "overload" } })
    expect(isTrustedSyntheticFixture(overloaded)).toBe(true)
    const overloadedFactory = createFixture(
      ((spec: SyntheticProviderFixtureSpec) => {
        overloadedSpec = spec as unknown as Json
        return syntheticProviderFixture(spec)
      }) as (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture,
      { options: { session: "overload" } },
    )
    expect(isTrustedSyntheticFixture(overloadedFactory)).toBe(true)
    expect(overloadedSpec?.options).toEqual({ session: "overload" })
  })

  test("rejects malformed controls and authority options without widening permissions", () => {
    const invalidControls: readonly { readonly label: string; readonly make: () => unknown }[] = [
      { label: "null controls", make: () => createFixture(null as never) },
      { label: "array controls", make: () => createFixture([] as never) },
      { label: "primitive controls", make: () => createFixture(1 as never) },
      { label: "unknown control key", make: () => createFixture({ permission: { allow: "*" } } as never) },
      { label: "null options", make: () => createFixture({ options: null as never }) },
      { label: "array options", make: () => createFixture({ options: [] as never }) },
      { label: "access option", make: () => createFixture({ options: { access: "all" } }) },
      { label: "accounts option", make: () => createFixture({ options: { accounts: {} } }) },
      { label: "allowUntestedHost option", make: () => createFixture({ options: { allowUntestedHost: true } }) },
      { label: "execution option", make: () => createFixture({ options: { execution: {} } }) },
      { label: "nested reserved option", make: () => createFixture({ options: { nested: { access: "all" } } }) },
      { label: "constructor option", make: () => createFixture({ options: { constructor: "x" } }) },
      { label: "null mcpStatus", make: () => createFixture({ mcpStatus: null as never }) },
      { label: "array mcpStatus", make: () => createFixture({ mcpStatus: [] as never }) },
      { label: "invalid mcp status", make: () => createFixture({ mcpStatus: { baku: { status: "broken" } } as never }) },
      { label: "failed mcp status without error", make: () => createFixture({ mcpStatus: { baku: { status: "failed" } } as never }) },
      { label: "failed mcp status with extra field", make: () => createFixture({ mcpStatus: { baku: { status: "failed", error: "synthetic", extra: true } } as never }) },
      { label: "connected mcp status with extra field", make: () => createFixture({ mcpStatus: { baku: { status: "connected", error: "synthetic" } } as never }) },
    ]
    for (const item of invalidControls) {
      expect(() => item.make(), item.label).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    }
  })

  test("keeps separate module trust distinct and honest", async () => {
    const require = createRequire(import.meta.url)
    const resolved = require.resolve("@we-the-rebel-alliance/plugin-contract/conformance")
    const chunk = /from "(\.\/chunks\/[^"]+\.js)"/.exec(readFileSync(resolved, "utf8"))?.[1]
    expect(chunk).toBeDefined()
    const chunkUrl = new URL(chunk!, pathToFileURL(resolved)).href
    const separate = (await import(`${chunkUrl}?separate-trust=1`)) as Pick<
      typeof import("@we-the-rebel-alliance/plugin-contract/conformance"),
      "syntheticProviderFixture" | "isTrustedSyntheticFixture"
    >
    expect(separate.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
    expect(separate.isTrustedSyntheticFixture(bakuSyntheticFixture)).toBe(false)
    expect(isTrustedSyntheticFixture(separate.syntheticProviderFixture({ plugin: "baku" }))).toBe(false)

    const reference = Object.freeze(
      structuredClone({
        plugin: EXPECTED_PLUGIN,
        accounts: [],
        state: EXPECTED_STATE,
        inputs: EXPECTED_INPUTS,
        expectedEffects: EXPECTED_EFFECTS,
      }),
    )
    const separateFixture = createFixture(separate.syntheticProviderFixture)
    expect(Object.keys(separateFixture).sort()).toEqual(["accounts", "expectedEffects", "inputs", "kind", "plugin", "state"])
    expect(separateFixture.kind).toBe("synthetic-provider-fixture")
    expect(separateFixture.plugin).toBe(reference.plugin)
    expect(separateFixture.accounts).toEqual(reference.accounts)
    expect(separateFixture.state).toEqual(reference.state)
    expect(separateFixture.inputs).toEqual(reference.inputs)
    expect(separateFixture.expectedEffects).toEqual(reference.expectedEffects)
    expect(separate.isTrustedSyntheticFixture(separateFixture)).toBe(true)
    expect(isTrustedSyntheticFixture(separateFixture)).toBe(false)

    let separateSpec: Json | undefined
    let separateTools: unknown
    const captured = createFixture((spec: SyntheticProviderFixtureSpec) => {
      expect(spec.plugin).toBe(reference.plugin)
      expect(spec.accounts).toEqual(reference.accounts)
      expect(spec.state).toEqual(reference.state)
      expect(spec.inputs).toEqual(reference.inputs)
      expect(spec.expectedEffects).toEqual(reference.expectedEffects)
      separateSpec = spec as unknown as Json
      separateTools = spec.mcp?.tools
      return separate.syntheticProviderFixture(spec)
    })
    expect(separateSpec?.plugin).toBe(reference.plugin)
    expect(separateTools).toEqual(EXPECTED_MCP_TOOLS)
    expect(separate.isTrustedSyntheticFixture(captured)).toBe(true)
    expect(isTrustedSyntheticFixture(captured)).toBe(false)
    expect(captured.state).toEqual(reference.state)
    expect(captured.inputs).toEqual(reference.inputs)
    expect(captured.expectedEffects).toEqual(reference.expectedEffects)
  })

  test("answers only declared Baku asks deterministically and rejects malformed asks", () => {
    const before = { action: "baku_script_run", resources: ["*"], probe: "refusal" }
    expect(bakuAnswerAsk(before as never)).toBe("deny")
    expect(before).toEqual({ action: "baku_script_run", resources: ["*"], probe: "refusal" })
    for (const probe of ["normal", "approval", "repeat", "uncertain"] as const) {
      expect(bakuAnswerAsk({ action: "baku_script_run", resources: ["*"], probe })).toBe("approve")
    }
    for (const action of ["baku.status", "baku.report", ...Object.keys(EXPECTED_MCP_ARGUMENTS).map((name) => `baku_${name}`)]) {
      expect(bakuAnswerAsk({ action, resources: ["*"], probe: "approval" }), action).toBe("approve")
    }
    const invalid: readonly unknown[] = [
      null,
      {},
      { action: "other.tool", resources: ["*"], probe: "approval" },
      { action: "baku_missing_tool", resources: ["*"], probe: "approval" },
      { action: "baku.scene_inspect", resources: ["*"], probe: "approval" },
      { action: "baku_script_run", resources: "not-a-list", probe: "approval" },
      { action: "baku_script_run", resources: [], probe: "approval" },
      { action: "baku_script_run", resources: [1], probe: "approval" },
      { action: "baku_script_run", resources: [""], probe: "approval" },
      { action: "baku_script_run", resources: ["other"], probe: "approval" },
      { action: "baku_script_run", resources: ["*", "other"], probe: "approval" },
      { action: "baku_script_run", resources: ["*", "*"], probe: "approval" },
      { action: "baku_script_run", resources: ["*"], probe: "bogus" },
      { action: "baku_script_run", resources: ["*"], probe: "refusal", extra: true },
    ]
    for (const ask of invalid) {
      expect(() => bakuAnswerAsk(ask as never)).toThrow(/INPUT_INVALID/)
    }
  })

  test("the fail-closed synthetic network adapter rejects every request with no state or effect", () => {
    const state = structuredClone(EXPECTED_STATE) as Json
    const before = structuredClone(state)
    const effects: SyntheticEffectInput[] = []
    const requests: SyntheticFetchRequest[] = [
      { url: "https://anoma.ly/fixture", method: "GET", headers: {}, body: "", json: null },
      { url: "https://github.com/fixture/archive", method: "POST", headers: {}, body: "synthetic", json: null },
      { url: "https://example.invalid/unexpected", method: "GET", headers: {}, body: "", json: null },
    ]
    for (const request of requests) {
      const frozen = structuredClone(request)
      expect(() => bakuFixtureFetch(request, contextFor(state, effects)), `${request.method} ${request.url}`).toThrow(/UNAVAILABLE/)
      expect(request).toEqual(frozen)
      expect(state).toEqual(before)
      expect(effects).toEqual([])
    }
    const bad = [
      () => bakuFixtureFetch(null as never, contextFor(state, effects)),
      () => bakuFixtureFetch([] as never, contextFor(state, effects)),
      () => bakuFixtureFetch({ ...requests[0]!, method: 1 } as never, contextFor(state, effects)),
      () => bakuFixtureFetch({ ...requests[0]!, method: " " }, contextFor(state, effects)),
      () => bakuFixtureFetch({ ...requests[0]!, url: 1 } as never, contextFor(state, effects)),
      () => bakuFixtureFetch({ ...requests[0]!, url: "" }, contextFor(state, effects)),
      () => bakuFixtureFetch(requests[0]!, null as never),
      () => bakuFixtureFetch(requests[0]!, { state, credentials: {} } as never),
      () => bakuFixtureFetch(requests[0]!, { state: [], credentials: {}, recordEffect() {} } as never),
    ]
    for (const attempt of bad) expect(attempt).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(state).toEqual(before)
    expect(effects).toEqual([])
  })

  test("drives all 41 positive raw MCP calls with exact results, independent state transitions and derived effects", () => {
    let attempts = 0
    let applied = 0
    for (const tool of Object.keys(EXPECTED_MCP_ARGUMENTS)) {
      const state = structuredClone(EXPECTED_STATE) as Json
      const effects: SyntheticEffectInput[] = []
      const call = callFor(tool)
      const snapshot = structuredClone(call)
      attempts += 1
      const result = bakuMcpCall(call, contextFor(state, effects))
      expect(result, tool).toEqual(EXPECTED_RESULTS[tool])
      expect(call, tool).toEqual(snapshot)
      const expected = EXPECTED_EFFECTS[`mcp:${tool}`]
      if (expected === undefined) {
        expect(effects, tool).toEqual([])
        expect(state, tool).toEqual(EXPECTED_STATE)
      } else {
        applied += 1
        expect(effects, tool).toHaveLength(1)
        expect({ operation: effects[0]!.operation, account: effects[0]!.account, target: effects[0]!.target }, tool).toEqual({
          operation: expected.operation,
          account: expected.account,
          target: expected.target,
        })
        expect(state, tool).toEqual(applyTransition(EXPECTED_STATE, expected.state))
      }
    }
    expect(attempts).toBe(41)
    expect(applied).toBe(23)
    expect(EXPECTED_MCP_TOOLS).toHaveLength(41)
    expect(EXPECTED_MCP_TOOLS.filter((tool) => tool.mutating)).toHaveLength(23)
  })

  test("rejects malformed calls with attempts counted separately from effects and no state change", () => {
    const state = structuredClone(EXPECTED_STATE) as Json
    const before = structuredClone(state)
    const effects: SyntheticEffectInput[] = []
    const context = contextFor(state, effects)
    const attempts: unknown[] = []
    const rejected = (call: unknown, code: RegExp) => {
      const snapshot = structuredClone(call)
      attempts.push(snapshot)
      expect(() => bakuMcpCall(call as SyntheticMcpCall, context)).toThrow(code)
      expect(call).toEqual(snapshot)
      expect(state).toEqual(before)
      expect(effects).toEqual([])
    }
    rejected(null, /SYNTHETIC_FIXTURE_INVALID/)
    rejected([], /SYNTHETIC_FIXTURE_INVALID/)
    rejected({ ...callFor("schema_search"), extra: true }, /INPUT_INVALID/)
    rejected({ ...callFor("schema_search"), server: "other" }, /INPUT_INVALID/)
    rejected({ ...callFor("schema_search"), server: "baku-main" }, /INPUT_INVALID/)
    rejected({ ...callFor("schema_search"), account: "main" }, /ACCOUNT_UNKNOWN/)
    rejected({ ...callFor("schema_search"), account: "default" }, /ACCOUNT_UNKNOWN/)
    rejected({ server: "baku", tool: "missing_tool", arguments: {} }, /UNKNOWN_TOOL/)
    rejected({ server: "baku", tool: "mcp:schema_search", arguments: { query: "render" } }, /UNKNOWN_TOOL/)
    rejected({ server: "baku", tool: "baku_schema_search", arguments: { query: "render" } }, /UNKNOWN_TOOL/)
    rejected({ ...callFor("schema_search"), arguments: null }, /INPUT_INVALID/)
    rejected({ ...callFor("schema_search"), arguments: [] }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "schema_search", arguments: { query: "render", extra: null } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "schema_search", arguments: { query: 1 } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "render_frame", arguments: { session: "main", path: "../escape.png" } }, /PATH_REFUSED/)
    rejected({ server: "baku", tool: "asset_load", arguments: { session: "main", path: "../../outside.glb" } }, /PATH_REFUSED/)
    rejected({ server: "baku", tool: "asset_import", arguments: { session: "main", path: "missing.glb" } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "scene_inspect", arguments: { session: "missing" } }, /SESSION_NOT_FOUND/)
    rejected({ server: "baku", tool: "scene_object_inspect", arguments: { session: "main", name: "Nope" } }, /OBJECT_NOT_FOUND/)
    rejected({ server: "baku", tool: "job_cancel", arguments: { job_id: "missing" } }, /JOB_NOT_FOUND/)
    rejected({ server: "baku", tool: "snapshot_restore", arguments: { session: "main", name: "missing" } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "session_save", arguments: { session: "main", path: "saves/existing.blend" } }, /PATH_EXISTS/)
    rejected({ server: "baku", tool: "session_open", arguments: { session: "main", path: "assets/missing.blend" } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "script_run", arguments: { session: "main", code: "FAIL" } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "script_run", arguments: { session: "main", code: "WRITE" } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "camera_fit", arguments: { session: "main", points: [{ world: [0, 0, 0] }], apply: true } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "camera_fit", arguments: { session: "main", points: [null], apply: true } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "camera_fit", arguments: { session: "main", points: [{ world: [0, 0, 0], pixel: [1, 2], extra: null }], apply: true } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "render_contact_sheet", arguments: { session: "main", path: "sheet.png", views: [{ label: "hero", extra: null }] } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "render_contact_sheet", arguments: { session: "main", path: "sheet.png", views: [null] } }, /INPUT_INVALID/)
    rejected({ server: "baku", tool: "config_set", arguments: { values: null } }, /INPUT_INVALID/)
    expect(attempts).toHaveLength(31)
    expect(state).toEqual(before)
    expect(effects).toEqual([])
    expect(() => bakuMcpCall(callFor("schema_search"), { state, credentials: {} } as never)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(() => bakuMcpCall(callFor("schema_search"), { state: [], credentials: {}, recordEffect() {} } as never)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(() => bakuMcpCall(callFor("schema_search"), { state, credentials: {}, recordEffect() {}, account: "main" } as never)).toThrow(/ACCOUNT_UNKNOWN/)

    const validState = structuredClone(EXPECTED_STATE) as Json
    const validEffects: SyntheticEffectInput[] = []
    expect(bakuMcpCall({ server: "baku", tool: "camera_fit", arguments: { session: "main", points: [{ world: [0, 0, 0], pixel: [1, 2] }], apply: true } }, contextFor(validState, validEffects))).toEqual({
      session: "main",
      applied: true,
      fits: 1,
    })
    expect(validEffects).toHaveLength(1)
    expect(validState).not.toEqual(EXPECTED_STATE)
  })

  test("records a refused attempt before and after an applied write without fabricated or double effects", () => {
    const state = structuredClone(EXPECTED_STATE) as Json
    const effects: SyntheticEffectInput[] = []
    const attempts: unknown[] = []
    const attempt = (call: SyntheticMcpCall) => {
      attempts.push(structuredClone(call))
      return () => bakuMcpCall(call, contextFor(state, effects))
    }

    const refusedBefore = { server: "baku", tool: "render_frame", arguments: { session: "main", path: "../escape.png" } }
    expect(attempt(refusedBefore as SyntheticMcpCall)).toThrow(/PATH_REFUSED/)
    expect(state).toEqual(EXPECTED_STATE)
    expect(effects).toEqual([])

    const nullExtra = { server: "baku", tool: "render_frame", arguments: { session: "main", path: "frame.png", extra: null } }
    expect(attempt(nullExtra as SyntheticMcpCall)).toThrow(/INPUT_INVALID/)
    expect(state).toEqual(EXPECTED_STATE)
    expect(effects).toEqual([])

    const approved = callFor("render_frame")
    expect(attempt(approved)()).toEqual(EXPECTED_RESULTS.render_frame!)
    const expected = EXPECTED_EFFECTS["mcp:render_frame"]!
    const afterApply = applyTransition(EXPECTED_STATE, expected.state)
    expect(state).toEqual(afterApply)
    expect(effects).toHaveLength(1)
    expect(checkEffect(effects, expected)).toBeUndefined()

    const refusedAfter = { server: "baku", tool: "render_frame", arguments: { session: "main", path: "frame.png", extra: true } }
    expect(attempt(refusedAfter as SyntheticMcpCall)).toThrow(/INPUT_INVALID/)
    expect(state).toEqual(afterApply)
    expect(effects).toHaveLength(1)

    expect(attempts).toEqual([refusedBefore, nullExtra, approved, refusedAfter])
    expect(attempts).toHaveLength(4)
    expect(effects).toHaveLength(1)
    expect(checkEffect([], expected)).toBe("missing effect")
    expect(checkEffect([effects[0]!, effects[0]!], expected)).toContain("expected one effect")
    expect(checkEffect([{ ...effects[0]!, account: "wrong" }], expected)).toBe("wrong account")
    expect(checkEffect([{ ...effects[0]!, target: "other" }], expected)).toBe("wrong target")
  })
})
