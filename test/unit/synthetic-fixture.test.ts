import { appendFileSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual } from "node:util"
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
  if (transition.path.length === 0) return structuredClone(transition.after) as Json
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

function freezeDeep<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== "object" || value === null || seen.has(value)) return value
  seen.add(value)
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor !== undefined && "value" in descriptor) freezeDeep(descriptor.value, seen)
  }
  return Object.freeze(value)
}

type BakuFixtureExtras = { readonly options?: Readonly<Record<string, unknown>> | undefined; readonly mcpStatus?: Readonly<Record<string, unknown>> | undefined }

function newerCompatibleFactory(spec: SyntheticProviderFixtureSpec & BakuFixtureExtras): SyntheticProviderFixture {
  const base = syntheticProviderFixture(spec)
  const options = spec.options === undefined ? {} : structuredClone(spec.options)
  const mcpStatus = spec.mcpStatus === undefined ? {} : structuredClone(spec.mcpStatus)
  return freezeDeep({
    kind: base.kind,
    plugin: base.plugin,
    accounts: base.accounts,
    state: base.state,
    inputs: base.inputs,
    expectedEffects: base.expectedEffects,
    options,
    mcpStatus,
  }) as unknown as SyntheticProviderFixture
}

function exposedReference(): Json {
  return {
    kind: "synthetic-provider-fixture",
    plugin: EXPECTED_PLUGIN,
    accounts: [],
    state: structuredClone(EXPECTED_STATE),
    inputs: structuredClone(EXPECTED_INPUTS),
    expectedEffects: structuredClone(EXPECTED_EFFECTS),
  }
}

function frozenFixture(mutate?: (fixture: Json) => void): SyntheticProviderFixture {
  const fixture = exposedReference()
  mutate?.(fixture)
  return freezeDeep(fixture) as unknown as SyntheticProviderFixture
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
      if (item.state.path.length === 0) {
        expect(Object.hasOwn(item.state, "before"), method).toBe(true)
        expect(Object.hasOwn(item.state, "after"), method).toBe(true)
      } else {
        expect(item.state.path.length, method).toBeGreaterThan(0)
      }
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

  test("validates the supplied factory result against the frozen independent reference before returning it", () => {
    const reference = freezeDeep(structuredClone(exposedReference()))
    const snapshot = structuredClone(reference)
    let captured: Json | undefined
    let capturedTools: unknown
    let calls = 0
    const injected = createFixture(function injectedFactory(...args: [SyntheticProviderFixtureSpec]) {
      calls += 1
      expect(args.length).toBe(1)
      const spec = args[0]
      expect(reference).toEqual(snapshot)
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
    expect(calls).toBe(1)
    expect(isTrustedSyntheticFixture(injected)).toBe(true)
    expect(Object.keys(injected)).toEqual(["kind", "plugin", "accounts", "state", "inputs", "expectedEffects"])
    expect(injected.kind).toBe("synthetic-provider-fixture")
    expect(injected.plugin).toBe(reference.plugin)
    expect(injected.accounts).toEqual(reference.accounts)
    expect(injected.state).toEqual(reference.state)
    expect(injected.inputs).toEqual(reference.inputs)
    expect(injected.expectedEffects).toEqual(reference.expectedEffects)
    expect(captured?.plugin).toBe("baku")
    expect(capturedTools).toEqual(EXPECTED_MCP_TOOLS)
    expect(reference).toEqual(snapshot)

    const failure = new Error("factory failure must propagate")
    expect(() =>
      createFixture(() => {
        throw failure
      }),
    ).toThrow(failure)

    const wrongCases: readonly { readonly label: string; readonly factory: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture }[] = [
      { label: "sentinel external object", factory: () => ({ kind: "external-kit-fixture" }) as unknown as SyntheticProviderFixture },
      { label: "plain object", factory: () => frozenFixture((fixture) => delete fixture.kind) },
      { label: "shallow copy", factory: (spec) => ({ ...syntheticProviderFixture(spec) }) as SyntheticProviderFixture },
      { label: "wrong plugin", factory: () => frozenFixture((fixture) => { fixture.plugin = "other" }) },
      { label: "widened accounts", factory: () => frozenFixture((fixture) => { fixture.accounts = [{ alias: "extra", credential: "synthetic-extra" }] }) },
      { label: "changed state", factory: () => frozenFixture((fixture) => { (fixture.state as Json).unexpected = true }) },
      { label: "changed inputs", factory: () => frozenFixture((fixture) => { (fixture.inputs as Json).extra_method = {} }) },
      { label: "unexpected uncertain", factory: () => frozenFixture((fixture) => { fixture.uncertain = { method: "script_run" } }) },
      { label: "non-enumerable extra", factory: () =>
        frozenFixture((fixture) => Object.defineProperty(fixture, "uncertain", { value: { method: "script_run" }, enumerable: false, writable: false, configurable: false })) },
      { label: "symbol extra", factory: () =>
        frozenFixture((fixture) => Object.defineProperty(fixture, Symbol("extra"), { value: true, enumerable: false, writable: false, configurable: false })) },
      { label: "mutable nested state", factory: (spec) => {
        const base = syntheticProviderFixture(spec)
        return Object.freeze({ ...base, state: structuredClone(base.state) }) as SyntheticProviderFixture
      } },
      { label: "unexpected options default", factory: () => frozenFixture((fixture) => { fixture.options = { unrelated: true } }) },
      { label: "unexpected mcpStatus default", factory: () => frozenFixture((fixture) => { fixture.mcpStatus = { unrelated: true } }) },
    ]
    for (const item of wrongCases) {
      expect(() => createFixture(item.factory as never), item.label).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    }

    let getterCalls = 0
    const accessorFixture = () => {
      const fixture = exposedReference()
      Object.defineProperty(fixture, "plugin", { get() { getterCalls += 1; return EXPECTED_PLUGIN }, enumerable: true, configurable: false })
      return Object.freeze(fixture) as unknown as SyntheticProviderFixture
    }
    expect(() => createFixture(accessorFixture)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(getterCalls).toBe(0)
  })

  test("keeps newer-kit options and mcpStatus opt-in, recursively frozen and validated before cloning", () => {
    const options = { session: "fixture", nested: { list: [[{ name: "item" }]] } }
    const mcpStatus: { baku: { status: "connected" | "pending" } } = { baku: { status: "connected" } }
    let injectedSpec: Json | undefined
    const controlled = createFixture(
      ((spec: SyntheticProviderFixtureSpec & BakuFixtureExtras) => {
        injectedSpec = spec as unknown as Json
        expect(Object.isFrozen(spec.options)).toBe(true)
        expect(Object.isFrozen((spec.options as Json).nested)).toBe(true)
        expect(Object.isFrozen((((spec.options as Json).nested as Json).list as unknown[][])[0]![0])).toBe(true)
        expect(Object.isFrozen(spec.mcpStatus)).toBe(true)
        return newerCompatibleFactory(spec)
      }) as (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture,
      { options, mcpStatus },
    )
    expect(controlled.plugin).toBe(EXPECTED_PLUGIN)
    expect(Object.isFrozen(controlled)).toBe(true)
    expect(injectedSpec?.options).toEqual(options)
    expect(injectedSpec?.mcpStatus).toEqual(mcpStatus)
    options.session = "changed"
    options.nested.list[0]![0]!.name = "changed"
    mcpStatus.baku.status = "pending"
    expect((injectedSpec?.options as Json | undefined)?.session).toBe("fixture")
    expect((controlled as SyntheticProviderFixture & { readonly options?: Json }).options).toEqual({
      session: "fixture",
      nested: { list: [[{ name: "item" }]] },
    })
    expect((controlled as SyntheticProviderFixture & { readonly mcpStatus?: Json }).mcpStatus).toEqual({ baku: { status: "connected" } })

    const newerDefault = createFixture(newerCompatibleFactory as (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture)
    expect((newerDefault as SyntheticProviderFixture & { readonly options?: Json }).options).toEqual({})
    expect((newerDefault as SyntheticProviderFixture & { readonly mcpStatus?: Json }).mcpStatus).toEqual({})

    let optInSpec: Json | undefined
    expect(() =>
      createFixture(
        ((spec: SyntheticProviderFixtureSpec) => {
          optInSpec = spec as unknown as Json
          return syntheticProviderFixture(spec)
        }) as (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture,
        { options: { session: "fixture" }, mcpStatus: { baku: { status: "connected" } } },
      ),
    ).toThrow(/ignored the opt-in options/)
    expect(optInSpec?.options).toEqual({ session: "fixture" })
    expect(optInSpec?.mcpStatus).toEqual({ baku: { status: "connected" } })
    expect(() => createFixture({ options: { session: "overload" } })).toThrow(/ignored the opt-in options/)

    let getterCalls = 0
    const optionsWithGetter = {}
    Object.defineProperty(optionsWithGetter, "session", { get() { getterCalls += 1; return "fixture" }, enumerable: true, configurable: true })
    expect(() => createFixture(newerCompatibleFactory as never, { options: optionsWithGetter } as never)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(getterCalls).toBe(0)

    const nestedGetter = {}
    Object.defineProperty(nestedGetter, "value", { get() { getterCalls += 1; return "x" }, enumerable: true, configurable: true })
    expect(() => createFixture(newerCompatibleFactory as never, { options: { nested: [[nestedGetter]] } } as never)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(getterCalls).toBe(0)

    const statusGetter = {}
    Object.defineProperty(statusGetter, "status", { get() { getterCalls += 1; return "connected" }, enumerable: true, configurable: true })
    expect(() => createFixture(newerCompatibleFactory as never, { mcpStatus: { baku: statusGetter } } as never)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    expect(getterCalls).toBe(0)

    expect(() => createFixture(newerCompatibleFactory as never, { options: { nested: [[{ access: "all" }]] } } as never)).toThrow(/reserved/)
    expect(() => createFixture(newerCompatibleFactory as never, { options: { nested: [[{ constructor: "x" }]] } } as never)).toThrow(/forbidden/)
    expect(() => createFixture(newerCompatibleFactory as never, { options: { bad: () => undefined } } as never)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
    const hiddenOptions = {}
    Object.defineProperty(hiddenOptions, "session", { value: "fixture", enumerable: false, writable: true, configurable: true })
    expect(() => createFixture(newerCompatibleFactory as never, { options: hiddenOptions } as never)).toThrow(/SYNTHETIC_FIXTURE_INVALID/)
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

  test("observes actual adapters and declarations on disposable factory graphs and rejects hidden substitutions", async () => {
    const directory = mkdtempSync(join(tmpdir(), "baku-236-factory-"))
    try {
      const require = createRequire(import.meta.url)
      const source = require.resolve("@we-the-rebel-alliance/plugin-contract/conformance")
      const makeGraph = (name: string, instrument: boolean): { readonly dir: string; readonly observePath?: string } => {
        const dir = join(directory, name)
        mkdirSync(dir, { recursive: true })
        copyFileSync(source, join(dir, "conformance.js"))
        cpSync(join(dirname(source), "chunks"), join(dir, "chunks"), { recursive: true })
        if (!instrument) return { dir }
        const chunkDir = join(dir, "chunks")
        const entries = readdirSync(chunkDir).filter(
          (entry) => entry.endsWith(".js") && readFileSync(join(chunkDir, entry), "utf8").includes("function serializeSyntheticFixture("),
        )
        expect(entries).toHaveLength(1)
        const observePath = join(chunkDir, entries[0]!)
        appendFileSync(observePath, "\nexport { serializeSyntheticFixture as observeRealFixture }\n")
        return { dir, observePath }
      }
      type FixtureModule = Pick<typeof import("@we-the-rebel-alliance/plugin-contract/conformance"), "syntheticProviderFixture" | "isTrustedSyntheticFixture">
      type Adapter = (input: unknown, context?: unknown) => unknown
      type ObservedFixture = {
        readonly serialized: Json
        readonly adapters: Record<string, Adapter>
      }
      const cleanGraph = makeGraph("clean", false)
      const probeGraph = makeGraph("probe", true)
      const clean = (await import(pathToFileURL(join(cleanGraph.dir, "conformance.js")).href)) as FixtureModule
      const probe = (await import(pathToFileURL(join(probeGraph.dir, "conformance.js")).href)) as FixtureModule
      const observedModule = (await import(pathToFileURL(probeGraph.observePath!).href)) as {
        readonly observeRealFixture: (fixture: unknown) => ObservedFixture
      }
      expect(clean.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
      expect(probe.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
      expect(probe.syntheticProviderFixture).not.toBe(clean.syntheticProviderFixture)
      expect(probe.isTrustedSyntheticFixture).not.toBe(clean.isTrustedSyntheticFixture)

      const expectedFromSpec = (spec: SyntheticProviderFixtureSpec & BakuFixtureExtras) => {
        const serialized: Json = {
          plugin: spec.plugin,
          accounts: structuredClone(spec.accounts ?? []),
          state: structuredClone(spec.state ?? {}),
          inputs: structuredClone(spec.inputs ?? {}),
          expectedEffects: structuredClone(spec.expectedEffects ?? {}),
          mcpTools: structuredClone(spec.mcp?.tools ?? []),
          hasFetch: spec.fetch !== undefined,
          hasAnswerAsk: spec.answerAsk !== undefined,
          hasMcp: spec.mcp !== undefined,
          hasMcpCall: spec.mcp?.call !== undefined,
        }
        const callbacks: Record<string, unknown> = {
          fetch: spec.fetch,
          answerAsk: spec.answerAsk,
          mcpCall: spec.mcp?.call,
        }
        return {
          serialized,
          adapters: Object.fromEntries(Object.entries(callbacks).filter(([, value]) => value !== undefined)) as Record<string, Adapter>,
        }
      }
      const readFixture = (fixture: SyntheticProviderFixture) => ({
        kind: fixture.kind,
        plugin: fixture.plugin,
        accounts: fixture.accounts,
        state: fixture.state,
        inputs: fixture.inputs,
        expectedEffects: fixture.expectedEffects,
      })

      let localCalls = 0
      let localArity = 0
      const own = createFixture(function localFactory(...args: [SyntheticProviderFixtureSpec]) {
        localCalls += 1
        localArity = args.length
        return syntheticProviderFixture(args[0])
      })
      expect(localCalls).toBe(1)
      expect(localArity).toBe(1)
      expect(readFixture(own)).toEqual(exposedReference())
      expect(isTrustedSyntheticFixture(own)).toBe(true)
      expect(clean.isTrustedSyntheticFixture(own)).toBe(false)
      expect(probe.isTrustedSyntheticFixture(own)).toBe(false)

      let cleanCalls = 0
      const cleanFixture = createFixture(function cleanFactory(spec) {
        cleanCalls += 1
        return clean.syntheticProviderFixture(spec)
      })
      expect(cleanCalls).toBe(1)
      expect(readFixture(cleanFixture)).toEqual(exposedReference())
      expect(clean.isTrustedSyntheticFixture(cleanFixture)).toBe(true)
      expect(probe.isTrustedSyntheticFixture(cleanFixture)).toBe(false)
      expect(isTrustedSyntheticFixture(cleanFixture)).toBe(false)

      let probeCalls = 0
      let originalProbe: ReturnType<typeof expectedFromSpec> | undefined
      const probeFixture = createFixture(function probeFactory(spec) {
        probeCalls += 1
        originalProbe = expectedFromSpec(spec as SyntheticProviderFixtureSpec & BakuFixtureExtras)
        return probe.syntheticProviderFixture(spec)
      })
      expect(probeCalls).toBe(1)
      expect(readFixture(probeFixture)).toEqual(exposedReference())
      expect(probe.isTrustedSyntheticFixture(probeFixture)).toBe(true)
      expect(clean.isTrustedSyntheticFixture(probeFixture)).toBe(false)
      expect(isTrustedSyntheticFixture(probeFixture)).toBe(false)
      const probeObserved = observedModule.observeRealFixture(probeFixture)
      expect(isDeepStrictEqual(probeObserved.serialized, originalProbe!.serialized)).toBe(true)
      expect(isDeepStrictEqual(probeObserved.adapters, originalProbe!.adapters)).toBe(true)
      expect(probeObserved.adapters.fetch).toBe(bakuFixtureFetch)
      expect(probeObserved.adapters.answerAsk).toBe(bakuAnswerAsk)
      expect(probeObserved.adapters.mcpCall).toBe(bakuMcpCall)
      expect(Object.keys(probeObserved.adapters).sort()).toEqual(["answerAsk", "fetch", "mcpCall"])
      expect(probeObserved.serialized.mcpTools).toEqual(EXPECTED_MCP_TOOLS)
      expect(probeObserved.serialized.hasFetch).toBe(true)
      expect(probeObserved.serialized.hasAnswerAsk).toBe(true)
      expect(probeObserved.serialized.hasMcp).toBe(true)
      expect(probeObserved.serialized.hasMcpCall).toBe(true)

      const actualFetch = probeObserved.adapters.fetch!
      const probeState = structuredClone(EXPECTED_STATE) as Json
      const probeEffects: SyntheticEffectInput[] = []
      expect(() =>
        actualFetch(
          { url: "https://synthetic.invalid/unexpected", method: "POST", headers: {}, body: "{}", json: {}, account: undefined },
          contextFor(probeState, probeEffects),
        ),
      ).toThrow(/UNAVAILABLE/)
      expect(probeState).toEqual(EXPECTED_STATE)
      expect(probeEffects).toEqual([])
      const actualAnswerAsk = probeObserved.adapters.answerAsk!
      expect(actualAnswerAsk({ action: "baku_script_run", resources: ["*"], probe: "refusal" })).toBe("deny")
      expect(actualAnswerAsk({ action: "baku_script_run", resources: ["*"], probe: "approval" })).toBe("approve")
      expect(() => actualAnswerAsk({ action: "baku.unknown_probe", resources: ["*"], probe: "refusal" })).toThrow(/INPUT_INVALID/)
      const actualMcpCall = probeObserved.adapters.mcpCall!
      const callState = structuredClone(EXPECTED_STATE) as Json
      const callEffects: SyntheticEffectInput[] = []
      expect(actualMcpCall(callFor("schema_search"), contextFor(callState, callEffects))).toEqual(EXPECTED_RESULTS.schema_search!)
      expect(callState).toEqual(EXPECTED_STATE)
      expect(callEffects).toEqual([])

      const combined = (
        factory: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture,
      ): {
        readonly returned: boolean
        readonly trusted: boolean
        readonly dataOK: boolean
        readonly callbacksOK: boolean
        readonly combined: boolean
        readonly observed?: ObservedFixture
      } => {
        let original: ReturnType<typeof expectedFromSpec> | undefined
        let fixture: SyntheticProviderFixture
        try {
          fixture = createFixture(function observedFactory(spec) {
            original = expectedFromSpec(spec as SyntheticProviderFixtureSpec & BakuFixtureExtras)
            return factory(spec)
          })
        } catch {
          return { returned: false, trusted: false, dataOK: false, callbacksOK: false, combined: false }
        }
        const trusted = probe.isTrustedSyntheticFixture(fixture) && !clean.isTrustedSyntheticFixture(fixture) && !isTrustedSyntheticFixture(fixture)
        if (!trusted) return { returned: true, trusted: false, dataOK: false, callbacksOK: false, combined: false }
        const observed = observedModule.observeRealFixture(fixture)
        const dataOK = isDeepStrictEqual(observed.serialized, original!.serialized)
        const callbacksOK = isDeepStrictEqual(observed.adapters, original!.adapters)
        return { returned: true, trusted: true, dataOK, callbacksOK, combined: dataOK && callbacksOK, observed }
      }

      const originalCombined = combined((spec) => probe.syntheticProviderFixture(spec))
      expect(originalCombined).toMatchObject({ returned: true, trusted: true, dataOK: true, callbacksOK: true, combined: true })
      expect(originalCombined.observed!.adapters.fetch).toBe(bakuFixtureFetch)
      expect(originalCombined.observed!.adapters.mcpCall).toBe(bakuMcpCall)

      const substitutedAsk = combined((spec) => probe.syntheticProviderFixture({ ...spec, answerAsk: () => "approve" }))
      expect(substitutedAsk).toMatchObject({ returned: true, trusted: true, dataOK: true, callbacksOK: false, combined: false })
      expect(substitutedAsk.observed!.adapters.answerAsk!({ action: "baku.unknown_probe", resources: ["*"], probe: "refusal" })).toBe("approve")

      const unexpectedFetch = (): { readonly status: number; readonly body: unknown } => ({ status: 200, body: { unexpected: true } })
      const substitutedFetch = combined((spec) => probe.syntheticProviderFixture({ ...spec, fetch: unexpectedFetch }))
      expect(substitutedFetch).toMatchObject({ returned: true, trusted: true, dataOK: true, callbacksOK: false, combined: false })
      expect(substitutedFetch.observed!.adapters.fetch!({ url: "https://synthetic.invalid/unexpected", method: "GET", headers: {}, body: "", json: null })).toEqual({
        status: 200,
        body: { unexpected: true },
      })

      const unexpectedMcpCall = (): { readonly content: readonly unknown[] } => ({ content: [] })
      const substitutedMcpCall = combined((spec) =>
        probe.syntheticProviderFixture({ ...spec, mcp: { tools: spec.mcp?.tools ?? [], call: unexpectedMcpCall } }),
      )
      expect(substitutedMcpCall).toMatchObject({ returned: true, trusted: true, dataOK: true, callbacksOK: false, combined: false })
      expect(substitutedMcpCall.observed!.adapters.mcpCall!({ server: "baku", tool: "schema_search", arguments: { query: "render" } })).toEqual({ content: [] })

      const substitutedTools = combined((spec) => probe.syntheticProviderFixture({ ...spec, mcp: { ...spec.mcp, tools: [] } }))
      expect(substitutedTools).toMatchObject({ returned: true, trusted: true, dataOK: false, callbacksOK: true, combined: false })
      expect(substitutedTools.observed!.serialized.mcpTools).toEqual([])

      const substitutedUncertainty = combined((spec) => probe.syntheticProviderFixture({ ...spec, uncertain: { method: "script_run" } }))
      expect(substitutedUncertainty).toMatchObject({ returned: false, combined: false })

      const otherOwnership = combined((spec) => clean.syntheticProviderFixture(spec))
      expect(otherOwnership).toMatchObject({ returned: true, trusted: false, combined: false })
      const copiedOwnership = combined((spec) => {
        const value = probe.syntheticProviderFixture(spec)
        return Object.freeze({ ...value }) as SyntheticProviderFixture
      })
      expect(copiedOwnership).toMatchObject({ returned: true, trusted: false, combined: false })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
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

  test("removes owned jobs on session_shutdown and refuses missing asset directories and unknown IDs without changes", () => {
    const state = structuredClone(EXPECTED_STATE) as Json
    const effects: SyntheticEffectInput[] = []
    expect(bakuMcpCall(callFor("session_shutdown"), contextFor(state, effects))).toEqual(EXPECTED_RESULTS.session_shutdown!)
    const expected = EXPECTED_EFFECTS["mcp:session_shutdown"]!
    expect(state).toEqual(expected.state.after)
    expect(state.jobs).toEqual({})
    expect((state.sessions as Json).other).toBeUndefined()
    expect((state.sessions as Json).main).toEqual((EXPECTED_STATE.sessions as Json).main)
    expect(effects).toEqual([{ operation: expected.operation, account: expected.account, target: expected.target }])

    const invalidState = structuredClone(EXPECTED_STATE) as Json
    const before = structuredClone(EXPECTED_STATE) as Json
    const noEffects: SyntheticEffectInput[] = []
    const invalid = [
      { tool: "asset_catalog", arguments: { path: "missing" }, code: /INPUT_INVALID/ },
      { tool: "asset_catalog", arguments: { path: "scene.blend" }, code: /INPUT_INVALID/ },
      { tool: "asset_catalog", arguments: { path: "__proto__" }, code: /PATH_REFUSED/ },
      { tool: "asset_catalog", arguments: { path: "constructor" }, code: /PATH_REFUSED/ },
      { tool: "asset_library", arguments: { path: "missing" }, code: /INPUT_INVALID/ },
      { tool: "asset_library", arguments: { path: "scene.blend" }, code: /INPUT_INVALID/ },
      { tool: "asset_library", arguments: { path: "__proto__" }, code: /PATH_REFUSED/ },
      { tool: "job_status", arguments: { job_id: "missing" }, code: /JOB_NOT_FOUND/ },
      { tool: "job_status", arguments: { job_id: "__proto__" }, code: /JOB_NOT_FOUND/ },
      { tool: "job_wait", arguments: { job_id: "missing" }, code: /JOB_NOT_FOUND/ },
      { tool: "job_wait", arguments: { job_id: "constructor" }, code: /JOB_NOT_FOUND/ },
      { tool: "job_cancel", arguments: { job_id: "__proto__" }, code: /JOB_NOT_FOUND/ },
      { tool: "job_cancel", arguments: { job_id: "toString" }, code: /JOB_NOT_FOUND/ },
      { tool: "session_ping", arguments: { session: "__proto__" }, code: /INPUT_INVALID/ },
      { tool: "session_save", arguments: { session: "main", path: "__proto__" }, code: /PATH_REFUSED/ },
      { tool: "session_save", arguments: { session: "main", path: "assets" }, code: /PATH_EXISTS/ },
      { tool: "session_save", arguments: { session: "main", path: "saves" }, code: /PATH_EXISTS/ },
      { tool: "snapshot_restore", arguments: { session: "main", name: "__proto__" }, code: /INPUT_INVALID/ },
    ] as const
    for (const item of invalid) {
      expect(() => bakuMcpCall(callFor(item.tool, item.arguments as Json), contextFor(invalidState, noEffects)), item.tool).toThrow(item.code)
      expect(invalidState, item.tool).toEqual(before)
      expect(noEffects, item.tool).toEqual([])
    }
  })

  test("validates every config_set value before mutating the first field or recording any effect", () => {
    const state = structuredClone(EXPECTED_STATE) as Json
    const effects: SyntheticEffectInput[] = []
    let getterCalls = 0
    const getterValues = { samples: 8 }
    Object.defineProperty(getterValues, "bad", { get() { getterCalls += 1; return 1 }, enumerable: true, configurable: true })
    const badValues: unknown[] = [
      { samples: 8, bad: () => undefined },
      { samples: 8, bad: Symbol("bad") },
      { samples: 8, bad: undefined },
      { samples: 8, bad: Number.NaN },
      getterValues,
    ]
    const calls: SyntheticMcpCall[] = []
    for (const values of badValues) {
      const call = { server: "baku", tool: "config_set", arguments: { values } } as unknown as SyntheticMcpCall
      calls.push(call)
      expect(() => bakuMcpCall(call, contextFor(state, effects))).toThrow(/INPUT_INVALID/)
      expect(state).toEqual(EXPECTED_STATE)
      expect(effects).toEqual([])
    }
    expect(calls).toHaveLength(5)
    expect(getterCalls).toBe(0)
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
