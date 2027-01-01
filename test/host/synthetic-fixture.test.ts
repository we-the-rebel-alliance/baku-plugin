import "./isolate.js"
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import { cleanup, startHost } from "./harness.js"
import { EXPECTED_MCP_ARGUMENTS, EXPECTED_METHODS, EXPECTED_PLUGIN, EXPECTED_VERSION } from "../conformance/independent.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const work = mkdtempSync(join(repo, "test", ".packed-fixture-"))
const packageDir = join(work, "package")
const fakeBinary = join(repo, "test", "fixtures", "fake-baku.mjs")
const testFileArguments = process.argv.slice(1).filter((argument) => argument.endsWith(".test.ts"))
const singleFileRun = testFileArguments.length === 1 && testFileArguments[0]!.endsWith("synthetic-fixture.test.ts")

setDefaultTimeout(180_000)

type Json = Record<string, unknown>
type Host = Awaited<ReturnType<typeof startHost>>

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

function asObject(value: unknown, label: string): Json {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} is not an object`)
  return value as Json
}

function pendingRows(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : ((value as { readonly data?: readonly unknown[] } | undefined)?.data ?? [])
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

async function expectRules(host: Host, level: "all" | "ask-changes" | "read-only"): Promise<void> {
  const agents = (await host.probe().agent.list()) as {
    data: { id: string; permissions: { action: string; resource: string; effect: string }[] }[]
  }
  expect(agents.data.length).toBeGreaterThan(0)
  for (const agent of agents.data) {
    if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
    for (const [method, expectation] of Object.entries(EXPECTED_METHODS)) {
      expect(evaluate(agent.permissions as never, actionFor(method), "*"), `${agent.id} ${actionFor(method)}`).toBe(expectedRule(expectation.class, level))
    }
  }
}

const CUBE = { name: "Cube", type: "MESH" } as const
const CAMERA = { name: "Camera", type: "CAMERA" } as const
const OTHER = { name: "Other", type: "MESH" } as const

function sessionRecord(name: string, overrides: Json = {}): Json {
  return {
    name,
    width: 1920,
    height: 1080,
    fps: 24,
    path: null,
    runScripts: false,
    fileScriptsRun: 0,
    scriptsSkipped: 0,
    objects: [structuredClone(CUBE), structuredClone(CAMERA)],
    cameraFits: 0,
    meshOps: 0,
    scriptRuns: 0,
    snapshots: {},
    bakes: [],
    saved: [],
    ...overrides,
  }
}

function baselineState(bakuRoot: string): Json {
  return {
    nextId: 5,
    dispatches: {},
    sessions: {
      main: sessionRecord("main", {
        snapshots: { base: [structuredClone(CUBE)] },
        bakes: ["RIGIDBODY"],
        cameraFits: 3,
        meshOps: 2,
        scriptRuns: 1,
      }),
      other: sessionRecord("other", {
        width: 640,
        height: 480,
        fps: 30,
        objects: [structuredClone(OTHER)],
        bakes: ["CLOTH"],
        cameraFits: 1,
        meshOps: 1,
        scriptRuns: 1,
      }),
    },
    jobs: {
      job1: {
        id: "job1",
        session: "other",
        status: "running",
        path: join(bakuRoot, "out", "held.mp4"),
        frames: 0,
        written: false,
      },
    },
    tasks: { existing: { id: "existing", title: "Seeded", status: "open" } },
    kv: { existing: "value" },
    config: { samples: 4 },
    assetCatalog: [],
    requests: {},
  }
}

function seedBaseline(paths: { readonly bakuState: string; readonly bakuRoot: string }): void {
  rmSync(join(paths.bakuRoot, "out"), { recursive: true, force: true })
  rmSync(join(paths.bakuRoot, "saves"), { recursive: true, force: true })
  mkdirSync(join(paths.bakuRoot, "out"), { recursive: true })
  mkdirSync(join(paths.bakuRoot, "assets"), { recursive: true })
  writeFileSync(join(paths.bakuRoot, "assets", "scene.blend"), "BLEND\n")
  writeFileSync(join(paths.bakuRoot, "assets", "model.blend"), "BLEND\n")
  writeFileSync(join(paths.bakuRoot, "assets", "asset.glb"), "GLB\n")
  writeFileSync(join(paths.bakuState, "state.json"), JSON.stringify(baselineState(paths.bakuRoot)))
}

function readFakeState(host: Host): Json {
  return JSON.parse(readFileSync(join(host.bakuState, "state.json"), "utf8")) as Json
}

interface ObservedTransportCall {
  readonly method: unknown
  readonly params: Json
  readonly name: unknown
  readonly arguments: unknown
}

function observedTransport(host: Host): readonly ObservedTransportCall[] {
  const path = join(host.bakuState, "calls.jsonl")
  if (!existsSync(path)) return []
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Json)
    .filter((raw) => !Array.isArray(raw.cli))
    .map((raw) => {
      const params = asObject(raw.params, "raw transport params")
      return { method: raw.method, params, name: params.name, arguments: params.arguments }
    })
}

function observedCliAttempts(host: Host): readonly (readonly string[])[] {
  const path = join(host.bakuState, "calls.jsonl")
  if (!existsSync(path)) return []
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Json)
    .filter((raw) => Array.isArray(raw.cli))
    .map((raw) => (raw.cli as unknown[]).map((part) => String(part)))
}

const SETUP_CLI_ATTEMPTS: readonly (readonly string[])[] = [
  ["--version"],
  ["mcp", "--session", "main"],
]
const LIVE_CLI_ATTEMPTS: readonly (readonly string[])[] = [
  ["daemon", "list"],
  ["--session", "main", "--no-start", "session.ping"],
]

function expectTransportCalls(
  observed: readonly ObservedTransportCall[],
  expected: readonly { readonly name: string; readonly arguments: Json }[],
): void {
  expect(observed.every((call) => call.method === "tools/call")).toBe(true)
  expect(observed.map((call) => ({ name: call.name, arguments: call.arguments }))).toEqual([...expected])
}

function expectedStatusOutput(): Json {
  return {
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
  }
}

function expectedReportOutput(
  level: "all" | "read-only",
  live: { readonly daemons?: number; readonly blenderVersion?: string | null; readonly gpu?: Json } = {},
): Json {
  return {
    version: EXPECTED_VERSION,
    state: "connected",
    host: { version: "2.6.7", range: "2.6.7", tested: false },
    accessMode: level,
    access: level === "all" ? { ask: 0, off: 0, run: 41 } : { ask: 0, off: 23, run: 18 },
    binary: { path: fakeBinary, version: "0.7.5", source: "option", verified: false, tested: true, supported: true },
    source: { type: "plugin", command: `${join(packageDir, "bin", "mcp.mjs")} ${fakeBinary} mcp --session main` },
    tools: 43,
    unknownCount: 0,
    unknownTools: [],
    blenderVersion: live.blenderVersion ?? null,
    daemons: live.daemons ?? 0,
    gpu: live.gpu ?? { enabled: null, backend: null, cyclesDevice: null, reason: null },
    problems: [],
    unguardedAgents: [],
    nextStep: "Nothing to do.",
  }
}

interface WorkspaceEntry {
  readonly kind: "directory" | "file" | "symlink" | "other"
  readonly mode: number
  readonly uid: number
  readonly gid: number
  readonly size: number
  readonly nlink: number
  readonly ino: number
  readonly dev: number
  readonly mtimeMs: number
  readonly ctimeMs: number
  readonly contentBase64?: string
  readonly linkTarget?: string
}

function workspaceTree(base: string): Record<string, WorkspaceEntry> {
  const found = Object.create(null) as Record<string, WorkspaceEntry>
  if (!existsSync(base)) return found
  const inspect = (path: string, key: string): void => {
    const stats = lstatSync(path)
    const kind: WorkspaceEntry["kind"] = stats.isSymbolicLink()
      ? "symlink"
      : stats.isDirectory()
        ? "directory"
        : stats.isFile()
          ? "file"
          : "other"
    found[key] = {
      kind,
      mode: stats.mode & 0o7777,
      uid: stats.uid,
      gid: stats.gid,
      size: stats.size,
      nlink: stats.nlink,
      ino: stats.ino,
      dev: stats.dev,
      mtimeMs: stats.mtimeMs,
      ctimeMs: stats.ctimeMs,
      ...(kind === "file" ? { contentBase64: readFileSync(path).toString("base64") } : {}),
      ...(kind === "symlink" ? { linkTarget: readlinkSync(path) } : {}),
    }
    if (kind === "directory") {
      for (const name of readdirSync(path).sort()) {
        inspect(join(path, name), key === "." ? name : `${key}/${name}`)
      }
    }
  }
  inspect(base, ".")
  return found
}

function expectMetadata(entry: WorkspaceEntry | undefined): void {
  expect(entry).toBeDefined()
  expect(Number.isInteger(entry!.mode)).toBe(true)
  expect(Number.isInteger(entry!.uid)).toBe(true)
  expect(Number.isInteger(entry!.gid)).toBe(true)
  expect(Number.isInteger(entry!.size)).toBe(true)
  expect(Number.isInteger(entry!.nlink)).toBe(true)
  expect(Number.isInteger(entry!.ino)).toBe(true)
  expect(Number.isInteger(entry!.dev)).toBe(true)
  expect(Number.isFinite(entry!.mtimeMs)).toBe(true)
  expect(Number.isFinite(entry!.ctimeMs)).toBe(true)
}

function expectWorkspaceWithAdditions(
  baseline: Record<string, WorkspaceEntry>,
  addedFiles: Readonly<Record<string, string>>,
  actual: Record<string, WorkspaceEntry>,
): void {
  if (Object.keys(addedFiles).length === 0) {
    expect(actual).toEqual(baseline)
    return
  }
  const addedDirectories = new Set<string>()
  for (const path of Object.keys(addedFiles)) {
    const parts = path.split("/")
    parts.pop()
    let current = ""
    for (const part of parts) {
      current = current === "" ? part : `${current}/${part}`
      addedDirectories.add(current)
    }
  }
  const expectedKeys = new Set([...Object.keys(baseline), ...addedDirectories, ...Object.keys(addedFiles)])
  expect(Object.keys(actual).sort()).toEqual([...expectedKeys].sort())
  for (const [key, before] of Object.entries(baseline)) {
    const after = actual[key]!
    expectMetadata(after)
    if (key === "." || (before.kind === "directory" && addedDirectories.has(key))) {
      expect({ kind: after.kind, mode: after.mode, uid: after.uid, gid: after.gid }, key).toEqual({
        kind: before.kind,
        mode: before.mode,
        uid: before.uid,
        gid: before.gid,
      })
      expect(after).not.toHaveProperty("linkTarget")
    } else {
      expect(after, key).toEqual(before)
    }
  }
  for (const directory of addedDirectories) {
    if (Object.hasOwn(baseline, directory)) continue
    const entry = actual[directory]
    expectMetadata(entry)
    expect(entry?.kind, directory).toBe("directory")
    expect(entry).not.toHaveProperty("linkTarget")
  }
  for (const [path, content] of Object.entries(addedFiles)) {
    const entry = actual[path]
    expectMetadata(entry)
    expect(entry, path).toMatchObject({
      kind: "file",
      contentBase64: Buffer.from(content, "utf8").toString("base64"),
      size: Buffer.byteLength(content, "utf8"),
    })
    expect(entry).not.toHaveProperty("linkTarget")
  }
}

function stateWithDispatch(base: Json, tool: string): Json {
  const expected = structuredClone(base)
  expected.dispatches = { [tool]: 1 }
  return expected
}

function sessionIn(state: Json, name: string): Json {
  return asObject(asObject(state.sessions, "sessions")[name], `session ${name}`)
}

function expectMcpSuccess(
  result: { ok: true; output?: unknown; sessionID: string } | { ok: false; code: string; message: string; sessionID: string },
  expected: Json,
  sessionID: string,
): void {
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.sessionID).toBe(sessionID)
  expect(Object.keys(result).sort()).toEqual(["ok", "output", "sessionID"])
  const output = asObject(result.output, "MCP output")
  expect(Object.keys(output).sort()).toEqual(["content", "isError", "structuredContent"])
  expect(output.isError).toBe(false)
  expect(output.structuredContent).toEqual(expected)
  expect(output.content).toEqual([{ type: "text", text: JSON.stringify(output.structuredContent) }])
}

function expectDeclined(result: { ok: boolean; code?: string; message?: string; sessionID: string }, sessionID: string): void {
  expect(result).toEqual({
    ok: false,
    code: "ForbiddenError",
    message: "The user declined the request",
    sessionID,
  })
}

function expectPermissionDenied(result: { ok: boolean; code?: string; message?: string; sessionID: string }, action: string, sessionID: string): void {
  expect(result).toEqual({
    ok: false,
    code: "ForbiddenError",
    message: `Permission denied: ${action}`,
    sessionID,
  })
}

function expectUncertainResult(result: { ok: boolean; code?: string; message?: string; output?: unknown; sessionID: string }, tool: string, sessionID: string): void {
  expect(result).toEqual({
    ok: true,
    output: {
      isError: true,
      content: [
        {
          type: "text",
          text: `MCP tool "${tool}" on server "baku" failed: UNCERTAIN: ${tool} applied its effect but the synthetic response was lost. Next step: Reconcile provider state before starting a new attempt.`,
        },
      ],
    },
    sessionID,
  })
}

interface MutationCase {
  readonly tool: string
  readonly args: Json
  readonly reply: Json
  readonly addedFiles: Record<string, string>
  readonly verify: (state: Json, base: Json) => void
}

const MUTATION_ORDER = Object.entries(EXPECTED_METHODS)
  .filter(([method, item]) => method.startsWith("mcp:") && item.class !== "read")
  .map(([method]) => method.slice("mcp:".length))

function mutationCases(root: string): { readonly base: Json; readonly cases: readonly MutationCase[] } {
  const abs = (path: string) => join(root, path)
  const base = baselineState(root)
  const definitions: Record<string, Omit<MutationCase, "tool">> = {
    session_open: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.session_open as Json),
      reply: { session: "main", opened: true, path: abs("assets/scene.blend") },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "session_open")
        asObject(expected.sessions, "sessions").main = sessionRecord("main", {
          path: abs("assets/scene.blend"),
          objects: [structuredClone(CUBE), structuredClone(CAMERA), { name: "scene.blend", type: "LIBRARY" }],
        })
        expect(state).toEqual(expected)
      },
    },
    session_reset: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.session_reset as Json),
      reply: { session: "other", reset: true, width: 1920, height: 1080, fps: 24 },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "session_reset")
        asObject(expected.sessions, "sessions").other = sessionRecord("other")
        expect(state).toEqual(expected)
      },
    },
    session_save: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.session_save as Json),
      reply: { session: "main", path: abs("saves/main.blend"), bytes: 23 },
      addedFiles: { "saves/main.blend": "BLENDER synthetic save\n" },
      verify(state, original) {
        const expected = stateWithDispatch(original, "session_save")
        const main = sessionIn(expected, "main")
        main.saved = [abs("saves/main.blend")]
        expect(state).toEqual(expected)
      },
    },
    session_shutdown: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.session_shutdown as Json),
      reply: { session: "other", shutdown: true },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "session_shutdown")
        delete asObject(expected.sessions, "sessions").other
        delete asObject(expected.jobs, "jobs").job1
        expect(state).toEqual(expected)
      },
    },
    camera_fit: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.camera_fit as Json),
      reply: { session: "main", applied: true, fits: 4 },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "camera_fit")
        sessionIn(expected, "main").cameraFits = 4
        expect(state).toEqual(expected)
      },
    },
    mesh_bmesh_ops: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.mesh_bmesh_ops as Json),
      reply: { session: "main", ops: "subdivide", mesh_ops: 3 },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "mesh_bmesh_ops")
        sessionIn(expected, "main").meshOps = 3
        expect(state).toEqual(expected)
      },
    },
    snapshot_save: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.snapshot_save as Json),
      reply: { session: "main", snapshot: "base" },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "snapshot_save")
        const main = sessionIn(expected, "main")
        asObject(main.snapshots, "snapshots").base = [structuredClone(CUBE), structuredClone(CAMERA)]
        expect(state).toEqual(expected)
      },
    },
    snapshot_restore: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.snapshot_restore as Json),
      reply: { session: "main", snapshot: "base", restored: true },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "snapshot_restore")
        sessionIn(expected, "main").objects = [structuredClone(CUBE)]
        expect(state).toEqual(expected)
      },
    },
    script_run: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.script_run as Json),
      reply: { session: "main", script_runs: 2, objects: 3, rolled_back: false },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "script_run")
        const main = sessionIn(expected, "main")
        main.objects = [structuredClone(CUBE), structuredClone(CAMERA), { name: "ScriptObject", type: "MESH" }]
        main.scriptRuns = 2
        expect(state).toEqual(expected)
      },
    },
    render_frame: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.render_frame as Json),
      reply: { session: "main", path: abs("out/frame.png"), bytes: 20 },
      addedFiles: { "out/frame.png": "SYNTHETIC_PNG_FRAME\n" },
      verify(state, original) {
        expect(state).toEqual(stateWithDispatch(original, "render_frame"))
      },
    },
    render_contact_sheet: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.render_contact_sheet as Json),
      reply: { session: "main", path: abs("out/sheet.png"), views: 1 },
      addedFiles: { "out/sheet.png": "SYNTHETIC_CONTACT_SHEET\n" },
      verify(state, original) {
        expect(state).toEqual(stateWithDispatch(original, "render_contact_sheet"))
      },
    },
    render_sequence: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.render_sequence as Json),
      reply: { session: "main", job_id: "job6", status: "complete", path: abs("out/sequence.mp4"), frames: 1 },
      addedFiles: { "out/sequence.mp4": "SYNTHETIC_SEQUENCE\n" },
      verify(state, original) {
        const expected = stateWithDispatch(original, "render_sequence")
        expected.nextId = 6
        asObject(expected.jobs, "jobs").job6 = {
          id: "job6",
          session: "main",
          status: "complete",
          path: abs("out/sequence.mp4"),
          frames: 1,
          written: true,
        }
        expect(state).toEqual(expected)
      },
    },
    bake_physics: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.bake_physics as Json),
      reply: { session: "main", type: "CLOTH", bakes: ["RIGIDBODY", "CLOTH"] },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "bake_physics")
        sessionIn(expected, "main").bakes = ["RIGIDBODY", "CLOTH"]
        expect(state).toEqual(expected)
      },
    },
    bake_clear: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.bake_clear as Json),
      reply: { session: "main", cleared: 1 },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "bake_clear")
        sessionIn(expected, "main").bakes = []
        expect(state).toEqual(expected)
      },
    },
    asset_load: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.asset_load as Json),
      reply: { session: "main", path: abs("assets/model.blend"), objects: 3 },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "asset_load")
        sessionIn(expected, "main").objects = [structuredClone(CUBE), structuredClone(CAMERA), { name: "model.blend", type: "LIBRARY" }]
        expect(state).toEqual(expected)
      },
    },
    asset_catalog: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.asset_catalog as Json),
      reply: { assets: ["asset.glb", "model.blend", "scene.blend"], cataloged: true },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "asset_catalog")
        expected.assetCatalog = ["asset.glb", "model.blend", "scene.blend"]
        expect(state).toEqual(expected)
      },
    },
    asset_export: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.asset_export as Json),
      reply: { session: "main", path: abs("out/model.glb"), bytes: 22 },
      addedFiles: { "out/model.glb": "SYNTHETIC_GLTF_EXPORT\n" },
      verify(state, original) {
        expect(state).toEqual(stateWithDispatch(original, "asset_export"))
      },
    },
    asset_import: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.asset_import as Json),
      reply: { session: "main", path: abs("assets/asset.glb"), objects: 3 },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "asset_import")
        sessionIn(expected, "main").objects = [structuredClone(CUBE), structuredClone(CAMERA), { name: "asset.glb", type: "IMPORTED" }]
        expect(state).toEqual(expected)
      },
    },
    image_save: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.image_save as Json),
      reply: { session: "main", path: abs("out/image.png"), bytes: 20 },
      addedFiles: { "out/image.png": "SYNTHETIC_PNG_IMAGE\n" },
      verify(state, original) {
        expect(state).toEqual(stateWithDispatch(original, "image_save"))
      },
    },
    config_set: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.config_set as Json),
      reply: { config: { samples: 8 } },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "config_set")
        expected.config = { samples: 8 }
        expect(state).toEqual(expected)
      },
    },
    job_cancel: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.job_cancel as Json),
      reply: { job_id: "job1", status: "cancelled", cancelled: true },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "job_cancel")
        const job = asObject(asObject(expected.jobs, "jobs").job1, "job1")
        job.status = "cancelled"
        job.written = false
        expect(state).toEqual(expected)
      },
    },
    task: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.task as Json),
      reply: { task: { id: "task-a", title: "Review", status: "open" } },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "task")
        asObject(expected.tasks, "tasks")["task-a"] = { id: "task-a", title: "Review", status: "open" }
        expect(state).toEqual(expected)
      },
    },
    put: {
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.put as Json),
      reply: { key: "note", stored: true },
      addedFiles: {},
      verify(state, original) {
        const expected = stateWithDispatch(original, "put")
        asObject(expected.kv, "kv").note = { a: 1 }
        expect(state).toEqual(expected)
      },
    },
  }
  return { base, cases: MUTATION_ORDER.map((tool) => ({ tool, ...definitions[tool]! })) }
}

function readCases(root: string): readonly { readonly tool: string; readonly args: Json; readonly reply: Json }[] {
  const abs = (path: string) => join(root, path)
  return [
    { tool: "ba_describe", args: structuredClone(EXPECTED_MCP_ARGUMENTS.ba_describe as Json), reply: { command: "render.frame", description: "synthetic Baku command" } },
    {
      tool: "session_list",
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.session_list as Json),
      reply: {
        sessions: [
          { session: "main", objects: 2, width: 1920, height: 1080, fps: 24 },
          { session: "other", objects: 1, width: 640, height: 480, fps: 30 },
        ],
      },
    },
    {
      tool: "session_ping",
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.session_ping as Json),
      reply: { ok: true, session: "main", blender_version: "5.3.0", gpu: { enabled: false, backend: "NONE", cycles_device: "CPU", reason: "no GPU" } },
    },
    {
      tool: "session_info",
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.session_info as Json),
      reply: { session: "main", width: 1920, height: 1080, fps: 24, objects: 2, snapshots: ["base"], bakes: ["RIGIDBODY"], script_runs: 1 },
    },
    {
      tool: "scene_inspect",
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.scene_inspect as Json),
      reply: { session: "main", objects: [structuredClone(CUBE), structuredClone(CAMERA)], count: 2 },
    },
    {
      tool: "scene_object_inspect",
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.scene_object_inspect as Json),
      reply: { session: "main", object: structuredClone(CUBE) },
    },
    {
      tool: "scene_overlaps",
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.scene_overlaps as Json),
      reply: { session: "main", overlaps: [], objects: ["Cube"] },
    },
    { tool: "scene_validate", args: structuredClone(EXPECTED_MCP_ARGUMENTS.scene_validate as Json), reply: { session: "main", valid: true, targets: [], problems: [] } },
    { tool: "camera_project", args: structuredClone(EXPECTED_MCP_ARGUMENTS.camera_project as Json), reply: { session: "main", points: [], occlusion: false } },
    { tool: "snapshot_diff", args: structuredClone(EXPECTED_MCP_ARGUMENTS.snapshot_diff as Json), reply: { session: "main", added: [], removed: [], changed: [] } },
    { tool: "asset_library", args: structuredClone(EXPECTED_MCP_ARGUMENTS.asset_library as Json), reply: { assets: ["asset.glb", "model.blend", "scene.blend"] } },
    { tool: "schema_search", args: structuredClone(EXPECTED_MCP_ARGUMENTS.schema_search as Json), reply: { results: [] } },
    { tool: "schema_describe", args: structuredClone(EXPECTED_MCP_ARGUMENTS.schema_describe as Json), reply: { name: "Image", schema: { type: "object" } } },
    { tool: "config_get", args: structuredClone(EXPECTED_MCP_ARGUMENTS.config_get as Json), reply: { config: { samples: 4 } } },
    { tool: "job_list", args: structuredClone(EXPECTED_MCP_ARGUMENTS.job_list as Json), reply: { jobs: [{ job_id: "job1", session: "other", status: "running", path: abs("out/held.mp4") }] } },
    {
      tool: "job_status",
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.job_status as Json),
      reply: { job_id: "job1", session: "other", status: "running", path: abs("out/held.mp4"), written: false },
    },
    {
      tool: "job_wait",
      args: structuredClone(EXPECTED_MCP_ARGUMENTS.job_wait as Json),
      reply: { job_id: "job1", session: "other", status: "running", path: abs("out/held.mp4"), written: false },
    },
    { tool: "wait", args: structuredClone(EXPECTED_MCP_ARGUMENTS.wait as Json), reply: { tasks: [{ id: "existing", title: "Seeded", status: "open" }] } },
  ]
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
  expect(statSync(join(packageDir, "bin", "mcp.mjs")).mode & 0o100, "packed bin/mcp.mjs has its owner executable bit").toBe(0o100)
  chmodSync(join(packageDir, "bin", "mcp.mjs"), 0o755)
})

afterAll(() => {
  rmSync(work, { recursive: true, force: true })
  if (singleFileRun) cleanup()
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

    let baselineWorkspace: Record<string, WorkspaceEntry> | undefined
    let finalWorkspace: Record<string, WorkspaceEntry> | undefined
    let finalState: Json | undefined
    let finalTransport: readonly ObservedTransportCall[] | undefined
    const host = await startHost({
      pluginRoot: packageDir,
      options: { access: "all" },
      seed: (paths) => {
        baselineWorkspace = workspaceTree(paths.bakuRoot)
      },
    })
    try {
      expect(observedCliAttempts(host)).toEqual([...SETUP_CLI_ATTEMPTS])
      expect(workspaceTree(host.bakuRoot)).toEqual(baselineWorkspace!)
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

      expect(await host.call("status", {})).toEqual({ ok: true, output: expectedStatusOutput() })
      expect(await host.call("report", {})).toEqual({ ok: true, output: expectedReportOutput("all") })

      const workspaceBefore = baselineWorkspace!
      expect(Object.keys(workspaceBefore).sort()).toEqual([".", "assets", "out"])
      for (const [key, entry] of Object.entries(workspaceBefore)) {
        expect(entry.kind, key).toBe("directory")
        expectMetadata(entry)
        expect(entry).not.toHaveProperty("contentBase64")
        expect(entry).not.toHaveProperty("linkTarget")
      }
      const rawSession = await host.createSession()
      const extraArgs = { query: "render", extra: null, nested: [null, { value: null }] }
      const extraResult = await host.callMcp("schema_search", extraArgs, rawSession)
      expectMcpSuccess(extraResult, { results: [] }, rawSession)
      expect(host.dispatchCount("schema_search")).toBe(1)
      const beforeRejected = readFakeState(host)
      const expectedBeforeRejected = {
        nextId: 0,
        dispatches: { schema_search: 1 },
        sessions: {},
        jobs: {},
        tasks: {},
        kv: {},
        config: {},
        assetCatalog: [],
        requests: {},
      }
      expect(beforeRejected).toEqual(expectedBeforeRejected)
      const rejectedArgs = { session: "bad", run_scripts: true, extra: null, nested: [null, { value: null }] }
      const rejectedResult = await host.callMcp("session_open", rejectedArgs, rawSession)
      expect(rejectedResult).toEqual({
        ok: true,
        output: {
          isError: true,
          content: [
            {
              type: "text",
              text: "INPUT_INVALID: run_scripts requires a .blend path. Next step: Pass an existing .blend path or omit run_scripts.",
            },
          ],
        },
        sessionID: rawSession,
      })
      expect(host.dispatchCount("session_open")).toBe(1)
      expect(host.dispatchCount("schema_search")).toBe(1)
      expect(readFakeState(host)).toEqual({
        nextId: 0,
        dispatches: { schema_search: 1, session_open: 1 },
        sessions: {},
        jobs: {},
        tasks: {},
        kv: {},
        config: {},
        assetCatalog: [],
        requests: {},
      })
      expect(Object.keys(asObject(readFakeState(host).sessions, "sessions"))).toEqual([])
      expectTransportCalls(observedTransport(host), [
        { name: "schema_search", arguments: extraArgs },
        { name: "session_open", arguments: rejectedArgs },
      ])
      expect(workspaceTree(host.bakuRoot)).toEqual(workspaceBefore)
      expect(readdirSync(join(host.bakuRoot, "assets"))).toEqual([])
      expect(readdirSync(join(host.bakuRoot, "out"))).toEqual([])
      finalState = readFakeState(host)
      finalWorkspace = workspaceTree(host.bakuRoot)
      finalTransport = observedTransport(host)
    } finally {
      await host.close()
    }
    expect(observedCliAttempts(host)).toEqual([...SETUP_CLI_ATTEMPTS, ...LIVE_CLI_ATTEMPTS])
    expect(readFakeState(host)).toEqual(finalState)
    expect(workspaceTree(host.bakuRoot)).toEqual(finalWorkspace)
    expect(observedTransport(host)).toEqual(finalTransport)
  })

  test("traces all CLI attempts including failures and complete raw arguments before validation, including unknown and rejected calls", () => {
    const rawState = join(work, "raw-state")
    const rawRoot = join(work, "raw-workspace")
    mkdirSync(rawState, { recursive: true })
    mkdirSync(join(rawRoot, "assets"), { recursive: true })
    writeFileSync(join(rawState, "state.json"), JSON.stringify({ sessions: { main: { name: "main" } } }))
    const firstArgs = { query: "render", extra: null, nested: [null, { value: null }] }
    const unknownArgs = { extra: null, nested: [null, { value: null }] }
    const directorySaveArgs = { session: "main", path: "assets" }
    const requests = [
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "schema_search", arguments: firstArgs } },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "missing_tool", arguments: unknownArgs } },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "session_save", arguments: directorySaveArgs } },
    ]
    const environment = { ...process.env, BAKU_RUNTIME_DIR: rawState, BAKU_FAKE_ROOT: rawRoot }
    const result = spawnSync(process.execPath, [fakeBinary, "mcp"], {
      cwd: rawRoot,
      env: environment,
      input: `${requests.map((request) => JSON.stringify(request)).join("\n")}\n`,
      encoding: "utf8",
    })
    expect(result.status, result.stderr).toBe(0)
    const responses = result.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { readonly result?: { readonly isError?: boolean; readonly content?: readonly { readonly text?: string }[] } })
    expect(responses[2]?.result?.isError).toBe(true)
    expect(responses[2]?.result?.content?.[0]?.text).toContain("PATH_EXISTS")
    const pendingDirectorySave = join(rawRoot, "assets")
    expect(statSync(pendingDirectorySave).isDirectory()).toBe(true)

    const version = spawnSync(process.execPath, [fakeBinary, "--version"], { cwd: rawRoot, env: environment, encoding: "utf8" })
    expect(version.status).toBe(0)
    const failedPing = spawnSync(process.execPath, [fakeBinary, "--session", "missing", "--no-start", "session.ping"], {
      cwd: rawRoot,
      env: environment,
      encoding: "utf8",
    })
    expect(failedPing.status).toBe(1)
    const unsupported = spawnSync(process.execPath, [fakeBinary, "bogus"], { cwd: rawRoot, env: environment, encoding: "utf8" })
    expect(unsupported.status).toBe(2)

    const lines = readFileSync(join(rawState, "calls.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Json)
    expect(lines).toEqual([
      { cli: ["mcp"] },
      ...requests,
      { cli: ["--version"] },
      { cli: ["--session", "missing", "--no-start", "session.ping"] },
      { cli: ["bogus"] },
    ])
    const state = JSON.parse(readFileSync(join(rawState, "state.json"), "utf8")) as Json
    expect(state.dispatches).toEqual({ schema_search: 1, session_save: 1 })
    expect(asObject(state.sessions, "sessions")).toEqual({ main: { name: "main" } })
    expect(readdirSync(join(rawRoot, "assets"))).toEqual([])
  })

  test("captures the complete workspace tree including empty directories, metadata, unexpected entries and symlink targets without following links", () => {
    const root = join(work, "tree-proof")
    const outside = join(work, "tree-outside")
    mkdirSync(join(root, "assets"), { recursive: true })
    mkdirSync(join(root, "out"), { recursive: true })
    mkdirSync(join(root, "empty", "nested"), { recursive: true })
    mkdirSync(join(root, "__proto__"), { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(root, "assets", "scene.blend"), "BLEND\n")
    chmodSync(join(root, "assets", "scene.blend"), 0o640)
    writeFileSync(join(root, "__proto__", "inside.txt"), "inside\n")
    writeFileSync(join(outside, "secret.txt"), "SECRET\n")
    symlinkSync(outside, join(root, "linked-dir"))
    symlinkSync(join(outside, "secret.txt"), join(root, "linked-file"))

    const initial = workspaceTree(root)
    expect(Object.getPrototypeOf(initial)).toBeNull()
    expect(Object.keys(initial).sort()).toEqual([
      ".",
      "__proto__",
      "__proto__/inside.txt",
      "assets",
      "assets/scene.blend",
      "empty",
      "empty/nested",
      "linked-dir",
      "linked-file",
      "out",
    ])
    expect(Object.hasOwn(initial, "__proto__")).toBe(true)
    const protoDirectory = Object.getOwnPropertyDescriptor(initial, "__proto__")?.value as WorkspaceEntry | undefined
    expect(protoDirectory?.kind).toBe("directory")
    expect(initial["__proto__/inside.txt"]).toMatchObject({
      kind: "file",
      contentBase64: Buffer.from("inside\n").toString("base64"),
    })
    for (const entry of Object.values(initial)) expectMetadata(entry)
    expect(initial.empty?.kind).toBe("directory")
    expect(initial["empty/nested"]?.kind).toBe("directory")
    expect(initial["linked-dir"]).toMatchObject({ kind: "symlink", linkTarget: outside })
    expect(initial["linked-dir"]).not.toHaveProperty("contentBase64")
    expect(initial["linked-file"]).toMatchObject({ kind: "symlink", linkTarget: join(outside, "secret.txt") })
    expect(initial["linked-file"]).not.toHaveProperty("contentBase64")
    expect(Object.keys(initial)).not.toContain("linked-dir/secret.txt")
    expect(initial["assets/scene.blend"]).toMatchObject({
      kind: "file",
      mode: 0o640,
      contentBase64: Buffer.from("BLEND\n").toString("base64"),
      size: 6,
    })

    chmodSync(join(root, "assets", "scene.blend"), 0o600)
    const chmodded = workspaceTree(root)
    expect(chmodded).not.toEqual(initial)
    expect(chmodded["assets/scene.blend"]?.mode).toBe(0o600)

    mkdirSync(join(root, "unexpected-empty"))
    writeFileSync(join(root, "unexpected.txt"), "unexpected")
    const withUnexpected = workspaceTree(root)
    expect(withUnexpected).not.toEqual(chmodded)
    expect(withUnexpected["unexpected-empty"]).toMatchObject({ kind: "directory" })
    expect(withUnexpected["unexpected.txt"]).toMatchObject({
      kind: "file",
      contentBase64: Buffer.from("unexpected").toString("base64"),
    })

    rmSync(join(root, "linked-file"))
    symlinkSync(join(root, "assets", "scene.blend"), join(root, "linked-file"))
    const retargeted = workspaceTree(root)
    expect(retargeted).not.toEqual(withUnexpected)
    expect(retargeted["linked-file"]).toMatchObject({ kind: "symlink", linkTarget: join(root, "assets", "scene.blend") })
    expect(retargeted["linked-file"]).not.toHaveProperty("contentBase64")

    rmSync(join(root, "empty"), { recursive: true })
    const withoutEmpty = workspaceTree(root)
    expect(withoutEmpty).not.toEqual(retargeted)
    expect(Object.keys(withoutEmpty)).not.toContain("empty")
    expect(Object.keys(withoutEmpty)).not.toContain("empty/nested")
  })

  test("asks freshly for all 23 raw mutations under ask-changes, proves the exact action and resource, zero dispatch before a scoped decision, complete replies, sibling state and no cached approval", async () => {
    expect(MUTATION_ORDER).toHaveLength(23)
    const prompts: { action: string; resources: string[]; decision: "once" | "reject" }[] = []
    const transportCalls: { name: string; arguments: Json }[] = []

    for (const [index, tool] of MUTATION_ORDER.entries()) {
      let baselineWorkspace: Record<string, WorkspaceEntry> | undefined
      let finalWorkspace: Record<string, WorkspaceEntry> | undefined
      let finalState: Json | undefined
      let finalTransport: readonly ObservedTransportCall[] | undefined
      const host = await startHost({
        pluginRoot: packageDir,
        options: { access: "ask-changes" },
        seed: (paths) => {
          seedBaseline(paths)
          baselineWorkspace = workspaceTree(paths.bakuRoot)
        },
      })
      try {
        expect(observedCliAttempts(host)).toEqual([...SETUP_CLI_ATTEMPTS])
        expect(workspaceTree(host.bakuRoot)).toEqual(baselineWorkspace!)
        if (index === 0) await expectRules(host, "ask-changes")
        const { base, cases } = mutationCases(host.bakuRoot)
        expect(cases.map((item) => item.tool)).toEqual(MUTATION_ORDER)
        const item = cases.find((entry) => entry.tool === tool)!
        expect(item, tool).toBeDefined()
        const sessionID = await host.createSession()
        const baselineTree = baselineWorkspace!
        const permissions = host.client.permission as unknown as {
          list(input: { readonly sessionID: string }): Promise<readonly unknown[] | { readonly data: readonly unknown[] }>
        }

        const attempt = async (args: Json, decision: "once" | "reject") => {
          const beforeState = readFakeState(host)
          const beforeFiles = workspaceTree(host.bakuRoot)
          const beforeTransport = observedTransport(host)
          const call = host.callMcp(tool, structuredClone(args), sessionID)
          const foundPrompt = await host.waitPermission(sessionID)
          const prompt = foundPrompt as
            | {
                readonly id: string
                readonly sessionID?: string
                readonly action: string
                readonly resources: readonly string[]
              }
            | undefined
          expect(prompt, `${tool} prompt`).toBeDefined()
          expect(prompt!.action).toBe(`baku_${tool}`)
          expect(prompt!.resources).toEqual(["*"])
          expect(prompt!.sessionID).toBe(sessionID)
          expect(readFakeState(host)).toEqual(beforeState)
          expect(workspaceTree(host.bakuRoot)).toEqual(beforeFiles)
          expect(host.dispatchCount(tool)).toBe((beforeState.dispatches as Record<string, number> | undefined)?.[tool] ?? 0)
          expect(observedTransport(host)).toEqual(beforeTransport)
          prompts.push({ action: prompt!.action, resources: [...prompt!.resources], decision })
          await host.replyPermission(sessionID, prompt!.id, decision)
          const result = await call
          return { result, beforeState, beforeFiles }
        }

        const declined = await attempt(item.args, "reject")
        expectDeclined(declined.result, sessionID)
        expect(readFakeState(host)).toEqual(base)
        expect(workspaceTree(host.bakuRoot)).toEqual(baselineTree)
        expect(host.dispatchCount(tool)).toBe(0)
        expect(observedTransport(host)).toEqual([])

        const approved = await attempt(item.args, "once")
        expectMcpSuccess(approved.result, item.reply, sessionID)
        const state = readFakeState(host)
        expect(state.dispatches).toEqual({ [tool]: 1 })
        expect(Object.keys(asObject(state.dispatches, "dispatches"))).toEqual([tool])
        item.verify(state, base)
        const approvedTree = workspaceTree(host.bakuRoot)
        expectWorkspaceWithAdditions(baselineTree, item.addedFiles, approvedTree)
        const approvedTransport = observedTransport(host)
        expectTransportCalls(approvedTransport, [{ name: tool, arguments: item.args }])
        transportCalls.push(...approvedTransport.map((call) => ({ name: call.name as string, arguments: call.arguments as Json })))

        const refreshedDeclined = await attempt(item.args, "reject")
        expectDeclined(refreshedDeclined.result, sessionID)
        expect(readFakeState(host)).toEqual(state)
        expect(workspaceTree(host.bakuRoot)).toEqual(approvedTree)
        expect(host.dispatchCount(tool)).toBe(1)
        expectTransportCalls(observedTransport(host), [{ name: tool, arguments: item.args }])
        expect(pendingRows(await permissions.list({ sessionID }))).toEqual([])
        finalState = readFakeState(host)
        finalWorkspace = workspaceTree(host.bakuRoot)
        finalTransport = observedTransport(host)
      } finally {
        await host.close()
      }
      expect(observedCliAttempts(host)).toEqual([...SETUP_CLI_ATTEMPTS])
      expect(readFakeState(host)).toEqual(finalState)
      expect(workspaceTree(host.bakuRoot)).toEqual(finalWorkspace)
      expect(observedTransport(host)).toEqual(finalTransport)
    }

    const expectedPrompts = MUTATION_ORDER.flatMap((tool) => [
      { action: `baku_${tool}`, resources: ["*"], decision: "reject" as const },
      { action: `baku_${tool}`, resources: ["*"], decision: "once" as const },
      { action: `baku_${tool}`, resources: ["*"], decision: "reject" as const },
    ])
    const expectedTransport = MUTATION_ORDER.map((tool) => ({ name: tool, arguments: structuredClone(EXPECTED_MCP_ARGUMENTS[tool] as Json) }))
    expect(prompts).toEqual(expectedPrompts)
    expect(prompts).toHaveLength(69)
    expect(transportCalls).toEqual(expectedTransport)
    expect(transportCalls).toHaveLength(23)
  })

  test("allows every read raw path with complete replies and refuses every non-read raw path under read-only with zero dispatch and no prompt", async () => {
    let baselineWorkspace: Record<string, WorkspaceEntry> | undefined
    let finalWorkspace: Record<string, WorkspaceEntry> | undefined
    let finalState: Json | undefined
    let finalTransport: readonly ObservedTransportCall[] | undefined
    const host = await startHost({
      pluginRoot: packageDir,
      options: { access: "read-only" },
      seed: (paths) => {
        seedBaseline(paths)
        baselineWorkspace = workspaceTree(paths.bakuRoot)
      },
    })
    try {
      expect(observedCliAttempts(host)).toEqual([...SETUP_CLI_ATTEMPTS])
      expect(workspaceTree(host.bakuRoot)).toEqual(baselineWorkspace!)
      await expectRules(host, "read-only")
      const base = baselineState(host.bakuRoot)
      const sessionID = await host.createSession()
      const permissions = host.client.permission as unknown as {
        list(input: { readonly sessionID: string }): Promise<readonly unknown[] | { readonly data: readonly unknown[] }>
      }
      const reads = readCases(host.bakuRoot)
      const mutations = MUTATION_ORDER.map((tool) => ({ tool, args: structuredClone(EXPECTED_MCP_ARGUMENTS[tool] as Json) }))
      expect(reads).toHaveLength(18)
      expect(mutations).toHaveLength(23)
      expect(reads.map((item) => item.tool).sort()).toEqual(
        Object.entries(EXPECTED_METHODS)
          .filter(([method, item]) => method.startsWith("mcp:") && item.class === "read")
          .map(([method]) => method.slice("mcp:".length))
          .sort(),
      )
      const expectedState = structuredClone(base)
      expectedState.dispatches = {}
      const expectedDispatches = expectedState.dispatches as Record<string, number>
      const baselineTree = baselineWorkspace!
      for (const item of reads) {
        expectedDispatches[item.tool] = 1
        const result = await host.callMcp(item.tool, structuredClone(item.args), sessionID)
        expectMcpSuccess(result, item.reply, sessionID)
        expect(host.dispatchCount(item.tool)).toBe(1)
        expect(readFakeState(host)).toEqual(expectedState)
        expect(workspaceTree(host.bakuRoot)).toEqual(baselineTree)
        const observed = observedTransport(host)
        const latest = observed.at(-1)
        expect(latest?.name).toBe(item.tool)
        expect(latest?.arguments).toEqual(item.args)
      }
      expect(pendingRows(await permissions.list({ sessionID }))).toEqual([])
      const observedReads = observedTransport(host)
      expectTransportCalls(
        observedReads,
        reads.map((item) => ({ name: item.tool, arguments: item.args })),
      )
      const beforeRefusals = readFakeState(host)
      const beforeFiles = workspaceTree(host.bakuRoot)
      expect(beforeRefusals).toEqual(expectedState)
      expect(asObject(beforeRefusals.dispatches, "dispatches")).toEqual(
        Object.fromEntries(reads.map((item) => [item.tool, 1])),
      )
      expect(asObject(beforeRefusals.sessions, "sessions")).toEqual(asObject(base.sessions, "sessions"))
      expect(asObject(beforeRefusals.jobs, "jobs")).toEqual(asObject(base.jobs, "jobs"))
      expect(asObject(beforeRefusals.config, "config")).toEqual(asObject(base.config, "config"))
      expect(asObject(beforeRefusals.tasks, "tasks")).toEqual(asObject(base.tasks, "tasks"))

      for (const item of mutations) {
        const result = await host.callMcp(item.tool, structuredClone(item.args), sessionID)
        expectPermissionDenied(result, `baku_${item.tool}`, sessionID)
        expect(host.dispatchCount(item.tool)).toBe(0)
        expect(readFakeState(host)).toEqual(beforeRefusals)
        expect(workspaceTree(host.bakuRoot)).toEqual(beforeFiles)
        expectTransportCalls(
          observedTransport(host),
          reads.map((read) => ({ name: read.tool, arguments: read.args })),
        )
      }
      expect(pendingRows(await permissions.list({ sessionID }))).toEqual([])
      expect(readFakeState(host)).toEqual(beforeRefusals)
      expect(workspaceTree(host.bakuRoot)).toEqual(baselineTree)
      expect(observedTransport(host)).toHaveLength(18)
      expect(observedTransport(host).map((item) => item.name).sort()).toEqual(
        Object.keys(EXPECTED_METHODS)
          .filter((method) => method.startsWith("mcp:"))
          .map((method) => method.slice("mcp:".length))
          .sort()
          .filter((tool) => !MUTATION_ORDER.includes(tool)),
      )

      const stableState = readFakeState(host)
      const stableWorkspace = workspaceTree(host.bakuRoot)
      const stableTransport = observedTransport(host)
      expect(await host.call("status", {})).toEqual({ ok: true, output: expectedStatusOutput() })
      expect(readFakeState(host)).toEqual(stableState)
      expect(workspaceTree(host.bakuRoot)).toEqual(stableWorkspace)
      expect(observedTransport(host)).toEqual(stableTransport)
      expect(pendingRows(await permissions.list({ sessionID }))).toEqual([])
      expect(await host.call("report", {})).toEqual({
        ok: true,
        output: expectedReportOutput("read-only", {
          daemons: 2,
          blenderVersion: "5.3.0",
          gpu: { enabled: false, backend: "NONE", cyclesDevice: "CPU", reason: "no GPU" },
        }),
      })
      expect(readFakeState(host)).toEqual(stableState)
      expect(workspaceTree(host.bakuRoot)).toEqual(stableWorkspace)
      expect(observedTransport(host)).toEqual(stableTransport)
      expect(observedTransport(host)).toHaveLength(18)
      expect(Object.keys(asObject(stableState.dispatches, "dispatches"))).toHaveLength(18)
      expect(pendingRows(await permissions.list({ sessionID }))).toEqual([])
      finalState = readFakeState(host)
      finalWorkspace = workspaceTree(host.bakuRoot)
      finalTransport = observedTransport(host)
    } finally {
      await host.close()
    }
    expect(observedCliAttempts(host)).toEqual([...SETUP_CLI_ATTEMPTS, ...LIVE_CLI_ATTEMPTS])
    expect(readFakeState(host)).toEqual(finalState)
    expect(workspaceTree(host.bakuRoot)).toEqual(finalWorkspace)
    expect(observedTransport(host)).toEqual(finalTransport)
  })

  test("applies the effect once and never retries for all 23 raw mutation paths when the synthetic transport reports uncertainty", async () => {
    expect(MUTATION_ORDER).toHaveLength(23)
    const transportCalls: { name: string; arguments: Json }[] = []
    for (const tool of MUTATION_ORDER) {
      let baselineWorkspace: Record<string, WorkspaceEntry> | undefined
      let finalWorkspace: Record<string, WorkspaceEntry> | undefined
      let finalState: Json | undefined
      let finalTransport: readonly ObservedTransportCall[] | undefined
      const host = await startHost({
        pluginRoot: packageDir,
        options: { access: "all" },
        seed: (paths) => {
          seedBaseline(paths)
          baselineWorkspace = workspaceTree(paths.bakuRoot)
        },
      })
      try {
        expect(observedCliAttempts(host)).toEqual([...SETUP_CLI_ATTEMPTS])
        expect(workspaceTree(host.bakuRoot)).toEqual(baselineWorkspace!)
        const { base, cases } = mutationCases(host.bakuRoot)
        const item = cases.find((entry) => entry.tool === tool)!
        expect(item, tool).toBeDefined()
        const sessionID = await host.createSession()
        const baselineTree = baselineWorkspace!
        host.writeControl({ uncertainTools: [tool] })
        const result = await host.callMcp(tool, structuredClone(item.args), sessionID)
        expectUncertainResult(result, tool, sessionID)
        expect(host.dispatchCount(tool), tool).toBe(1)
        const state = readFakeState(host)
        expect(state.dispatches).toEqual({ [tool]: 1 })
        item.verify(state, base)
        const affectedTree = workspaceTree(host.bakuRoot)
        expectWorkspaceWithAdditions(baselineTree, item.addedFiles, affectedTree)
        const observed = observedTransport(host)
        expectTransportCalls(observed, [{ name: tool, arguments: item.args }])
        transportCalls.push(...observed.map((call) => ({ name: call.name as string, arguments: call.arguments as Json })))
        await Bun.sleep(25)
        expect(host.dispatchCount(tool), `${tool} no automatic retry`).toBe(1)
        expect(readFakeState(host)).toEqual(state)
        expect(workspaceTree(host.bakuRoot)).toEqual(affectedTree)
        expectTransportCalls(observedTransport(host), [{ name: tool, arguments: item.args }])
        finalState = readFakeState(host)
        finalWorkspace = workspaceTree(host.bakuRoot)
        finalTransport = observedTransport(host)
      } finally {
        await host.close()
      }
      expect(observedCliAttempts(host)).toEqual([...SETUP_CLI_ATTEMPTS])
      expect(readFakeState(host)).toEqual(finalState)
      expect(workspaceTree(host.bakuRoot)).toEqual(finalWorkspace)
      expect(observedTransport(host)).toEqual(finalTransport)
    }
    expect(transportCalls).toEqual(
      MUTATION_ORDER.map((tool) => ({ name: tool, arguments: structuredClone(EXPECTED_MCP_ARGUMENTS[tool] as Json) })),
    )
    expect(transportCalls).toHaveLength(23)
  })
})
