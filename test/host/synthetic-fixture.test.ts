import "./isolate.js"
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import { cleanup, startHost } from "./harness.js"
import { EXPECTED_METHODS, EXPECTED_PLUGIN, EXPECTED_VERSION } from "../conformance/independent.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const work = mkdtempSync(join(repo, "test", ".packed-fixture-"))
const packageDir = join(work, "package")

setDefaultTimeout(180_000)

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

function pendingRows(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : ((value as { readonly data?: readonly unknown[] } | undefined)?.data ?? [])
}

function toolResult(output: unknown): unknown {
  const record = output as { readonly structuredContent?: unknown; readonly content?: readonly { readonly text?: string }[] } | undefined
  if (record?.structuredContent !== undefined) return record.structuredContent
  const text = record?.content?.[0]?.text
  if (typeof text === "string") return JSON.parse(text)
  return output
}

function actionFor(method: string): string {
  return method.startsWith("mcp:") ? `${EXPECTED_PLUGIN}_${method.slice("mcp:".length)}` : `${EXPECTED_PLUGIN}.${method}`
}

function expectedRule(className: string, level: "all" | "ask-changes" | "read-only"): "allow" | "ask" | "deny" {
  if (className === "read") return "allow"
  if (level === "all") return "allow"
  if (level === "ask-changes") return "ask"
  return "deny"
}

interface FakeState {
  readonly dispatches?: Record<string, number>
  readonly sessions?: Record<string, { readonly objects?: readonly { readonly name: string }[]; readonly scriptRuns?: number }>
}

beforeAll(() => {
  mkdirSync(packageDir, { recursive: true })
  const packed = JSON.parse(
    execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", work], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, npm_config_cache: join(work, "npm-cache"), npm_config_offline: "true" },
    }),
  ) as [{ readonly filename: string }]
  execFileSync("tar", ["-xzf", join(work, packed[0].filename), "-C", packageDir, "--strip-components=1"])
  for (const file of ["dist/index.js", "dist/tui.js", "bin/mcp.mjs"]) {
    const packedBytes = readFileSync(join(packageDir, file))
    const committedBytes = readFileSync(join(repo, file))
    expect(sha256(packedBytes), file).toBe(sha256(committedBytes))
    expect(Buffer.compare(packedBytes, committedBytes), file).toBe(0)
  }
  expect(statSync(join(packageDir, "bin", "mcp.mjs")).mode & 0o111, "packed bin/mcp.mjs is executable").toBe(0o111)
  chmodSync(join(packageDir, "bin", "mcp.mjs"), 0o755)
})

afterAll(() => {
  rmSync(work, { recursive: true, force: true })
  cleanup()
})

describe("the byte-checked packed Baku entry over the programmatic fixture", () => {
  test("checks the packed manifest and registers all 41 MCP tools plus status and report with exact independent rules", async () => {
    const pkg = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
      readonly name: string
      readonly version: string
      readonly capabilities: {
        readonly accounts?: unknown
        readonly plugin: { readonly name: string; readonly host: { readonly opencode: string; readonly tested: unknown[] } }
        readonly methods: Record<string, { readonly class?: unknown; readonly accounts?: unknown; readonly effect?: unknown }>
      }
    }
    expect(pkg.name).toBe("@we-the-rebel-alliance/baku-plugin")
    expect(pkg.version).toBe(EXPECTED_VERSION)
    expect(pkg.capabilities.plugin.name).toBe(EXPECTED_PLUGIN)
    expect(pkg.capabilities.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
    expect(pkg.capabilities.accounts).toBeUndefined()
    expect(Object.keys(pkg.capabilities.methods).sort()).toEqual(Object.keys(EXPECTED_METHODS).sort())
    expect(Object.keys(pkg.capabilities.methods)).toHaveLength(43)
    for (const [method, expected] of Object.entries(EXPECTED_METHODS)) {
      const actual = pkg.capabilities.methods[method]
      expect(actual?.class, method).toBe(expected.class)
      expect(actual?.accounts, method).toBe(expected.accounts)
      expect(actual?.effect, method).toBe(expected.effect)
    }

    const host = await startHost({ pluginRoot: packageDir, options: { access: "all" } })
    try {
      const tools = (await host.probe().tool.list()).filter((tool) => tool.options?.namespace === EXPECTED_PLUGIN)
      expect(tools).toHaveLength(43)
      const expectedIds = [
        "baku_status",
        "baku_report",
        ...Object.keys(EXPECTED_METHODS)
          .filter((method) => method.startsWith("mcp:"))
          .map((method) => `baku_${method.slice("mcp:".length)}`),
      ].sort()
      expect(tools.map((tool) => tool.id).sort()).toEqual(expectedIds)
      for (const [method] of Object.entries(EXPECTED_METHODS)) {
        const id = method.startsWith("mcp:") ? `baku_${method.slice("mcp:".length)}` : `baku_${method}`
        const tool = tools.find((entry) => entry.id === id)
        expect(tool, id).toBeDefined()
        expect(tool?.options?.namespace, id).toBe(EXPECTED_PLUGIN)
        if (method.startsWith("mcp:")) {
          expect(tool?.options?.permission, id).toBeUndefined()
        } else {
          expect(tool?.options?.permission, id).toBe(actionFor(method))
        }
      }
      const agents = (await host.probe().agent.list()) as {
        data: { id: string; permissions: { action: string; resource: string; effect: string }[] }[]
      }
      expect(agents.data.length).toBeGreaterThan(0)
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        for (const [method, expectation] of Object.entries(EXPECTED_METHODS)) {
          expect(evaluate(agent.permissions as never, actionFor(method), "*"), `${agent.id} ${actionFor(method)}`).toBe(expectedRule(expectation.class, "all"))
        }
      }

      const status = await host.call("status", {})
      expect(status.ok).toBe(true)
      if (status.ok) {
        expect(status.output).toEqual({
          name: EXPECTED_PLUGIN,
          version: EXPECTED_VERSION,
          host: {
            version: "2.6.7",
            range: "2.6.7",
            tested: [],
            note: "OpenCode 2.6.7 is the supported target for baku, and has not been recorded as tested yet.",
          },
          state: "ready",
          accounts: [],
          unguardedAgents: [],
          nextStep: null,
        })
      }
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) {
        expect(report.output).toMatchObject({
          version: EXPECTED_VERSION,
          state: "connected",
          tools: 43,
          unknownCount: 0,
          unknownTools: [],
          accessMode: "all",
          unguardedAgents: [],
          problems: [],
        })
      }
    } finally {
      await host.close()
    }
  })

  test("asks freshly for each raw mutation under ask-changes, honours decline and approval, and never caches an approval or duplicates an effect", async () => {
    const host = await startHost({ pluginRoot: packageDir, options: { access: "ask-changes" } })
    try {
      const agents = (await host.probe().agent.list()) as {
        data: { id: string; permissions: { action: string; resource: string; effect: string }[] }[]
      }
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        for (const [method, expectation] of Object.entries(EXPECTED_METHODS)) {
          expect(evaluate(agent.permissions as never, actionFor(method), "*"), `${agent.id} ${actionFor(method)}`).toBe(expectedRule(expectation.class, "ask-changes"))
        }
      }

      const readState = () => host.readState() as FakeState
      const sessionID = await host.createSession()
      const prompts: string[] = []
      const attempts: { tool: string; decision: "once" | "reject"; ok: boolean; dispatch: number }[] = []
      const invoke = async (tool: string, args: Record<string, unknown>, decision: "once" | "reject") => {
        const call = host.callMcp(tool, args, sessionID)
        const prompt = await host.waitPermission(sessionID)
        expect(prompt, `${tool} permission prompt`).toBeDefined()
        prompts.push(prompt!.action)
        expect(prompt!.resources).toEqual(["*"])
        await host.replyPermission(sessionID, prompt!.id, decision)
        const result = await call
        const dispatch = host.dispatchCount(tool)
        attempts.push({ tool, decision, ok: result.ok, dispatch })
        return { prompt, result, dispatch }
      }
      const permissions = host.client.permission as unknown as {
        list(input: { readonly sessionID: string }): Promise<readonly unknown[] | { readonly data: readonly unknown[] }>
      }

      const read = await host.callMcp("schema_search", { query: "render" }, sessionID)
      expect(read.ok).toBe(true)
      if (read.ok) expect(toolResult(read.output)).toEqual({ results: [] })
      expect(host.dispatchCount("schema_search")).toBe(1)
      const readPending = await permissions.list({ sessionID })
      expect(pendingRows(readPending)).toEqual([])

      const resetDeclined = await invoke("session_reset", { session: "main" }, "reject")
      expect(resetDeclined.prompt?.action).toBe("baku_session_reset")
      expect(resetDeclined.result.ok).toBe(false)
      expect(resetDeclined.dispatch).toBe(0)
      expect(readState().sessions?.main).toBeUndefined()

      const resetApproved = await invoke("session_reset", { session: "main" }, "once")
      expect(resetApproved.prompt?.action).toBe("baku_session_reset")
      expect(resetApproved.result.ok).toBe(true)
      if (resetApproved.result.ok) {
        expect(toolResult(resetApproved.result.output)).toEqual({ session: "main", reset: true, width: 1920, height: 1080, fps: 24 })
      }
      expect(resetApproved.dispatch).toBe(1)
      expect(readState().sessions?.main).toBeDefined()

      const scriptDeclined = await invoke("script_run", { session: "main", code: "ADD_OBJECT" }, "reject")
      expect(scriptDeclined.prompt?.action).toBe("baku_script_run")
      expect(scriptDeclined.result.ok).toBe(false)
      expect(scriptDeclined.dispatch).toBe(0)
      expect(readState().sessions?.main?.objects?.length).toBe(2)

      const scriptApproved = await invoke("script_run", { session: "main", code: "ADD_OBJECT" }, "once")
      expect(scriptApproved.prompt?.action).toBe("baku_script_run")
      expect(scriptApproved.result.ok).toBe(true)
      if (scriptApproved.result.ok) {
        expect(toolResult(scriptApproved.result.output)).toEqual({ session: "main", script_runs: 1, objects: 3, rolled_back: false })
      }
      expect(scriptApproved.dispatch).toBe(1)
      expect(readState().sessions?.main?.objects?.length).toBe(3)
      expect(readState().sessions?.main?.scriptRuns).toBe(1)

      const scriptReplayedDeclined = await invoke("script_run", { session: "main", code: "ADD_OBJECT" }, "reject")
      expect(scriptReplayedDeclined.prompt?.action).toBe("baku_script_run")
      expect(scriptReplayedDeclined.result.ok).toBe(false)
      expect(scriptReplayedDeclined.dispatch).toBe(1)
      expect(readState().sessions?.main?.objects?.length).toBe(3)
      expect(readState().sessions?.main?.scriptRuns).toBe(1)

      const scriptSecondApproved = await invoke("script_run", { session: "main", code: "ADD_OBJECT" }, "once")
      expect(scriptSecondApproved.result.ok).toBe(true)
      if (scriptSecondApproved.result.ok) {
        expect(toolResult(scriptSecondApproved.result.output)).toEqual({ session: "main", script_runs: 2, objects: 3, rolled_back: false })
      }
      expect(scriptSecondApproved.dispatch).toBe(2)
      expect(readState().sessions?.main?.scriptRuns).toBe(2)

      const framePath = join(host.bakuRoot, "out", "frame.png")
      const exportDeclined = await invoke("render_frame", { session: "main", path: "frame.png" }, "reject")
      expect(exportDeclined.prompt?.action).toBe("baku_render_frame")
      expect(exportDeclined.result.ok).toBe(false)
      expect(exportDeclined.dispatch).toBe(0)
      expect(existsSync(framePath)).toBe(false)

      const exportApproved = await invoke("render_frame", { session: "main", path: "frame.png" }, "once")
      expect(exportApproved.prompt?.action).toBe("baku_render_frame")
      expect(exportApproved.result.ok).toBe(true)
      if (exportApproved.result.ok) {
        expect(toolResult(exportApproved.result.output)).toEqual({ session: "main", path: framePath, bytes: 20 })
      }
      expect(exportApproved.dispatch).toBe(1)
      expect(readFileSync(framePath, "utf8")).toBe("SYNTHETIC_PNG_FRAME\n")

      const exportReplayDeclined = await invoke("render_frame", { session: "main", path: "frame.png" }, "reject")
      expect(exportReplayDeclined.prompt?.action).toBe("baku_render_frame")
      expect(exportReplayDeclined.result.ok).toBe(false)
      expect(exportReplayDeclined.dispatch).toBe(1)
      expect(readFileSync(framePath, "utf8")).toBe("SYNTHETIC_PNG_FRAME\n")

      const clearDeclined = await invoke("bake_clear", { session: "main" }, "reject")
      expect(clearDeclined.prompt?.action).toBe("baku_bake_clear")
      expect(clearDeclined.result.ok).toBe(false)
      expect(clearDeclined.dispatch).toBe(0)

      const clearApproved = await invoke("bake_clear", { session: "main" }, "once")
      expect(clearApproved.prompt?.action).toBe("baku_bake_clear")
      expect(clearApproved.result.ok).toBe(true)
      if (clearApproved.result.ok) expect(toolResult(clearApproved.result.output)).toEqual({ session: "main", cleared: 0 })
      expect(clearApproved.dispatch).toBe(1)

      expect(prompts).toEqual([
        "baku_session_reset",
        "baku_session_reset",
        "baku_script_run",
        "baku_script_run",
        "baku_script_run",
        "baku_script_run",
        "baku_render_frame",
        "baku_render_frame",
        "baku_render_frame",
        "baku_bake_clear",
        "baku_bake_clear",
      ])
      expect(attempts).toEqual([
        { tool: "session_reset", decision: "reject", ok: false, dispatch: 0 },
        { tool: "session_reset", decision: "once", ok: true, dispatch: 1 },
        { tool: "script_run", decision: "reject", ok: false, dispatch: 0 },
        { tool: "script_run", decision: "once", ok: true, dispatch: 1 },
        { tool: "script_run", decision: "reject", ok: false, dispatch: 1 },
        { tool: "script_run", decision: "once", ok: true, dispatch: 2 },
        { tool: "render_frame", decision: "reject", ok: false, dispatch: 0 },
        { tool: "render_frame", decision: "once", ok: true, dispatch: 1 },
        { tool: "render_frame", decision: "reject", ok: false, dispatch: 1 },
        { tool: "bake_clear", decision: "reject", ok: false, dispatch: 0 },
        { tool: "bake_clear", decision: "once", ok: true, dispatch: 1 },
      ])
      const state = readState()
      expect(state.dispatches).toEqual({
        schema_search: 1,
        session_reset: 1,
        script_run: 2,
        render_frame: 1,
        bake_clear: 1,
      })
      expect(Object.keys(state.dispatches ?? {})).toEqual(["schema_search", "session_reset", "script_run", "render_frame", "bake_clear"])
      expect(state.sessions?.main?.scriptRuns).toBe(2)
      expect(state.sessions?.main?.objects?.map((object) => object.name)).toEqual(["Cube", "Camera", "ScriptObject"])
      expect(readdirSync(join(host.bakuRoot, "out"))).toEqual(["frame.png"])
    } finally {
      await host.close()
    }
  })

  test("refuses every non-read raw and plugin path under read-only with zero dispatch, no prompt and no file effect", async () => {
    const host = await startHost({ pluginRoot: packageDir, options: { access: "read-only" } })
    try {
      const agents = (await host.probe().agent.list()) as {
        data: { id: string; permissions: { action: string; resource: string; effect: string }[] }[]
      }
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        for (const [method, expectation] of Object.entries(EXPECTED_METHODS)) {
          expect(evaluate(agent.permissions as never, actionFor(method), "*"), `${agent.id} ${actionFor(method)}`).toBe(expectedRule(expectation.class, "read-only"))
        }
      }

      const sessionID = await host.createSession()
      const permissions = host.client.permission as unknown as {
        list(input: { readonly sessionID: string }): Promise<readonly unknown[] | { readonly data: readonly unknown[] }>
      }
      const read = await host.callMcp("schema_search", { query: "render" }, sessionID)
      expect(read.ok).toBe(true)
      if (read.ok) expect(toolResult(read.output)).toEqual({ results: [] })
      const list = await host.callMcp("session_list", {}, sessionID)
      expect(list.ok).toBe(true)
      if (list.ok) expect(toolResult(list.output)).toEqual({ sessions: [] })
      expect(host.dispatchCount("schema_search")).toBe(1)
      expect(host.dispatchCount("session_list")).toBe(1)

      const refused = [
        ["session_reset", { session: "main" }],
        ["session_open", { session: "main", path: "assets/scene.blend" }],
        ["script_run", { session: "main", code: "ADD_OBJECT" }],
        ["render_frame", { session: "main", path: "frame.png" }],
        ["bake_clear", { session: "main" }],
        ["asset_export", { session: "main", path: "model.glb" }],
        ["config_set", { values: { samples: 8 } }],
        ["session_shutdown", { session: "main" }],
      ] as const
      for (const [tool, args] of refused) {
        const attempt = await host.callMcp(tool, { ...args }, sessionID)
        expect(attempt.ok, tool).toBe(false)
        expect(host.dispatchCount(tool), tool).toBe(0)
      }
      const pending = await permissions.list({ sessionID })
      expect(pendingRows(pending)).toEqual([])
      expect(Object.keys(host.readState().sessions ?? {})).toEqual([])
      expect(readdirSync(join(host.bakuRoot, "out"))).toEqual([])
      expect(host.readState().dispatches).toEqual({ schema_search: 1, session_list: 1 })

      const status = await host.call("status", {})
      expect(status.ok).toBe(true)
      if (status.ok) {
        expect(status.output).toMatchObject({ name: EXPECTED_PLUGIN, version: EXPECTED_VERSION, state: "ready", accounts: [] })
      }
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ version: EXPECTED_VERSION, tools: 43, unknownCount: 0 })
    } finally {
      await host.close()
    }
  })
})
