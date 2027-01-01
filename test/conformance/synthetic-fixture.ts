/**
 * The programmatic Baku synthetic fixture for plugin-contract conformance.
 *
 * Baku declares no accounts, no sources, no actions and no provider HTTP for its two plugin methods (`status` and
 * `report`). Its 41 raw MCP tools belong to the local `ba mcp` server and are classified in `capabilities.methods`.
 * This fixture models that local server as a strict in-memory synthetic backend: each declared tool has exact positive
 * arguments, each read leaves state untouched, and each mutating tool validates the exact arguments before changing
 * one independently declared target path and recording one derived operation/account/target effect. A rejected call
 * never changes state or records an effect, and the fixture never calls Blender, a real `ba` binary, a network, a
 * browser, an account or a model.
 *
 * `createFixture(factory = syntheticProviderFixture)` returns whatever the injected public factory returns, so a caller
 * and a separate `runConformance` share that factory's own trust identity. Newer-kit `options` and controlled
 * `mcpStatus` inputs are passed through only when supplied; authority options are refused. The pinned contract's
 * generic worker is not run by this repository's direct tests: the packed registration and permission proofs live in
 * `test/host/synthetic-fixture.test.ts` and `test/unit/synthetic-fixture.test.ts`.
 */
import {
  type SyntheticAsk,
  type SyntheticAskDecision,
  type SyntheticExpectedEffect,
  type SyntheticFetchRequest,
  type SyntheticFetchResponse,
  type SyntheticMcpCall,
  type SyntheticMcpTool,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
  syntheticProviderFixture,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.js"

type JsonObject = Record<string, unknown>

const plain = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value)

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype", "toJSON"])
const RESERVED_OPTIONS = new Set(["access", "accounts", "allowUntestedHost", "execution"])
const ASK_PROBES = new Set(["normal", "refusal", "approval", "repeat", "uncertain"])
const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const SAVE_CONTENT = "BLENDER synthetic save\n"
const SAVE_BYTES = 23
const ACCOUNT = "default"

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== "object" || value === null) return value
  if (seen.has(value)) return value
  seen.add(value)
  for (const child of Object.values(value)) deepFreeze(child, seen)
  return Object.freeze(value)
}

function fail(code: string, message: string, next: string): Error {
  return new Error(`${code}: ${message}. Next step: ${next}`)
}

function clone<T>(value: T): T {
  return structuredClone(value)
}

function checkArgs(tool: string, args: JsonObject, allowed: readonly string[], required: readonly string[] = allowed): void {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) throw fail("INPUT_INVALID", `${tool} does not accept argument ${JSON.stringify(key)}`, "Pass only the declared synthetic fixture arguments.")
  }
  for (const key of required) {
    if (!Object.hasOwn(args, key)) throw fail("INPUT_INVALID", `${tool} requires argument ${JSON.stringify(key)}`, `Pass ${key}.`)
  }
}

function stringArg(args: JsonObject, key: string): string {
  const value = args[key]
  if (typeof value !== "string" || value.trim() === "") {
    throw fail("INPUT_INVALID", `${key} must be a non-empty string`, `Pass a non-empty string for ${key}.`)
  }
  return value
}

function optionalStringArg(args: JsonObject, key: string): string | undefined {
  if (!Object.hasOwn(args, key)) return undefined
  return stringArg(args, key)
}

function booleanArg(args: JsonObject, key: string): boolean {
  const value = args[key]
  if (typeof value !== "boolean") throw fail("INPUT_INVALID", `${key} must be true or false`, `Pass a boolean for ${key}.`)
  return value
}

function stringArrayArg(args: JsonObject, key: string): string[] {
  const value = args[key]
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.trim() === "")) {
    throw fail("INPUT_INVALID", `${key} must be an array of non-empty strings`, `Pass a string array for ${key}.`)
  }
  return [...value] as string[]
}

function sessionNameArg(args: JsonObject, key = "session"): string {
  const value = stringArg(args, key)
  if (!SESSION_NAME.test(value)) throw fail("INPUT_INVALID", `${key} is not a valid Baku session name`, "Use 1-64 [A-Za-z0-9._-] characters starting with a letter or digit.")
  return value
}

function validateCameraPoints(value: unknown): void {
  if (!Array.isArray(value)) throw fail("INPUT_INVALID", "points must be an array", "Pass an array of { world, pixel } or { object, pixel } points.")
  for (const [index, point] of value.entries()) {
    if (!plain(point)) throw fail("INPUT_INVALID", `points[${index}] must be an object`, "Pass a world or object point with a pixel.")
    for (const key of Object.keys(point)) {
      if (key !== "world" && key !== "object" && key !== "pixel") {
        throw fail("INPUT_INVALID", `points[${index}] does not accept field ${JSON.stringify(key)}`, "Pass only world, object and pixel.")
      }
    }
    const hasWorld = Object.hasOwn(point, "world")
    const hasObject = Object.hasOwn(point, "object")
    if (hasWorld === hasObject) throw fail("INPUT_INVALID", `points[${index}] needs exactly one of world or object`, "Pass a world point or an object point.")
    if (hasWorld) {
      const world = point.world
      if (!Array.isArray(world) || world.length !== 3 || world.some((coordinate) => typeof coordinate !== "number" || !Number.isFinite(coordinate))) {
        throw fail("INPUT_INVALID", `points[${index}].world must be three finite numbers`, "Pass [x, y, z].")
      }
    }
    if (hasObject && (typeof point.object !== "string" || point.object.trim() === "")) {
      throw fail("INPUT_INVALID", `points[${index}].object must be a non-empty string`, "Pass an object name.")
    }
    const pixel = point.pixel
    if (!Array.isArray(pixel) || pixel.length !== 2 || pixel.some((coordinate) => typeof coordinate !== "number" || !Number.isFinite(coordinate))) {
      throw fail("INPUT_INVALID", `points[${index}].pixel must be two finite numbers`, "Pass [x, y] pixel coordinates.")
    }
  }
}

function validateContactSheetViews(value: unknown): number {
  if (!Array.isArray(value) || value.length === 0) {
    throw fail("INPUT_INVALID", "views must be a non-empty array", "Pass at least one labelled view.")
  }
  for (const [index, view] of value.entries()) {
    if (!plain(view)) throw fail("INPUT_INVALID", `views[${index}] must be an object`, "Pass a { label } view.")
    for (const key of Object.keys(view)) {
      if (key !== "label") throw fail("INPUT_INVALID", `views[${index}] does not accept field ${JSON.stringify(key)}`, "Pass only the exact label field.")
    }
    if (typeof view.label !== "string" || view.label.trim() === "") {
      throw fail("INPUT_INVALID", `views[${index}].label must be a non-empty string`, "Pass a non-empty view label.")
    }
  }
  return value.length
}

function safeRelativePath(value: string, label: string, allowDot = false): string {
  if (value.startsWith("/") || value.includes("\\") || value.includes("\0")) {
    throw fail("PATH_REFUSED", `${label} is not a confined relative path`, "Use a relative path under its synthetic workspace scope.")
  }
  const segments = value.split("/")
  if (segments.some((segment) => segment === "" || segment === ".." || (segment === "." && !allowDot))) {
    throw fail("PATH_REFUSED", `${label} escapes or is not a confined relative path`, "Use a relative path under its synthetic workspace scope.")
  }
  if (segments.some((segment) => FORBIDDEN_KEYS.has(segment))) {
    throw fail("PATH_REFUSED", `${label} contains a forbidden path segment`, "Choose a normal path without reserved object keys.")
  }
  if (!allowDot && value === ".") throw fail("PATH_REFUSED", `${label} must name a file`, "Pass a relative file path.")
  return value
}

function rootFilePath(args: JsonObject, key: string): string {
  return safeRelativePath(stringArg(args, key), key)
}

function assetFilePath(path: string, label = "path"): string {
  const relative = safeRelativePath(path, label)
  if (relative === ".") throw fail("PATH_REFUSED", `${label} must name an asset file`, "Pass a file under the synthetic assets directory.")
  return `assets/${relative}`
}

function outputDestination(path: string): string {
  const relative = safeRelativePath(path, "path")
  if (relative === ".") throw fail("PATH_REFUSED", "path must name an output file", "Pass a file under the synthetic out directory.")
  return `out/${relative}`
}

function basename(path: string): string {
  return path.split("/").at(-1) ?? path
}

function stateSessions(state: JsonObject): JsonObject {
  const sessions = state.sessions
  if (!plain(sessions)) throw fail("SYNTHETIC_FIXTURE_INVALID", "the fixture state has no sessions map", "Start from BAKU_FIXTURE_STATE.")
  return sessions
}

function stateSession(state: JsonObject, name: string): JsonObject {
  const sessions = stateSessions(state)
  if (!Object.hasOwn(sessions, name)) throw fail("SESSION_NOT_FOUND", `no synthetic Baku session named ${JSON.stringify(name)}`, "Create it with session_open or session_reset first.")
  const session = sessions[name]
  if (!plain(session)) throw fail("SESSION_NOT_FOUND", `no synthetic Baku session named ${JSON.stringify(name)}`, "Create it with session_open or session_reset first.")
  if (!Array.isArray(session.objects) || !Array.isArray(session.bakes) || !plain(session.snapshots)) {
    throw fail("SYNTHETIC_FIXTURE_INVALID", `the synthetic session ${JSON.stringify(name)} is malformed`, "Start from BAKU_FIXTURE_STATE.")
  }
  return session
}

function stateWorkspaceFiles(state: JsonObject): JsonObject {
  const workspace = state.workspace
  if (!plain(workspace) || !plain(workspace.files)) {
    throw fail("SYNTHETIC_FIXTURE_INVALID", "the fixture state has no workspace files map", "Start from BAKU_FIXTURE_STATE.")
  }
  return workspace.files
}

function stateOutputs(state: JsonObject): JsonObject {
  if (!plain(state.outputs)) throw fail("SYNTHETIC_FIXTURE_INVALID", "the fixture state has no outputs map", "Start from BAKU_FIXTURE_STATE.")
  return state.outputs
}

function stateJobs(state: JsonObject): JsonObject {
  if (!plain(state.jobs)) throw fail("SYNTHETIC_FIXTURE_INVALID", "the fixture state has no jobs map", "Start from BAKU_FIXTURE_STATE.")
  return state.jobs
}

function stateTasks(state: JsonObject): JsonObject {
  if (!plain(state.tasks)) throw fail("SYNTHETIC_FIXTURE_INVALID", "the fixture state has no tasks map", "Start from BAKU_FIXTURE_STATE.")
  return state.tasks
}

function stateKv(state: JsonObject): JsonObject {
  if (!plain(state.kv)) throw fail("SYNTHETIC_FIXTURE_INVALID", "the fixture state has no kv map", "Start from BAKU_FIXTURE_STATE.")
  return state.kv
}

function stateConfig(state: JsonObject): JsonObject {
  if (!plain(state.config)) throw fail("SYNTHETIC_FIXTURE_INVALID", "the fixture state has no config map", "Start from BAKU_FIXTURE_STATE.")
  return state.config
}

function stateAssetCatalog(state: JsonObject): JsonObject {
  if (!plain(state.assetCatalog)) throw fail("SYNTHETIC_FIXTURE_INVALID", "the fixture state has no assetCatalog map", "Start from BAKU_FIXTURE_STATE.")
  return state.assetCatalog
}

function assetNames(state: JsonObject, prefix = ""): string[] {
  const files = stateWorkspaceFiles(state)
  const normalized = prefix === "" || prefix === "." ? "" : `${prefix.replace(/\/+$/, "")}/`
  return Object.keys(files)
    .filter((key) => key.startsWith(`assets/${normalized}`))
    .map((key) => key.slice("assets/".length))
    .sort()
}

function assetDirectories(state: JsonObject): Set<string> {
  const directories = new Set<string>(["."])
  for (const key of Object.keys(stateWorkspaceFiles(state))) {
    if (!key.startsWith("assets/")) continue
    const parts = key.slice("assets/".length).split("/")
    parts.pop()
    let current = ""
    for (const part of parts) {
      current = current === "" ? part : `${current}/${part}`
      directories.add(current)
    }
  }
  return directories
}

function workspaceDirectories(state: JsonObject): Set<string> {
  const directories = new Set<string>(["."])
  for (const key of Object.keys(stateWorkspaceFiles(state))) {
    const parts = key.split("/")
    parts.pop()
    let current = ""
    for (const part of parts) {
      current = current === "" ? part : `${current}/${part}`
      directories.add(current)
    }
  }
  return directories
}

function defaultSession(): JsonObject {
  return { path: null, objects: ["Cube", "Camera"], snapshots: {}, bakes: [], cameraFits: 0, meshOps: 0, scripts: 0 }
}

function initialMain(): JsonObject {
  return {
    path: null,
    objects: ["Cube", "Camera", "Scratch"],
    snapshots: { base: ["Cube", "Camera"] },
    bakes: ["RIGIDBODY"],
    cameraFits: 0,
    meshOps: 0,
    scripts: 0,
  }
}

function initialOther(): JsonObject {
  return {
    path: "assets/scene.blend",
    objects: ["Other"],
    snapshots: {},
    bakes: ["CLOTH"],
    cameraFits: 2,
    meshOps: 1,
    scripts: 1,
  }
}

function initialState(): JsonObject {
  return {
    sessions: { main: initialMain(), other: initialOther() },
    workspace: {
      files: {
        "assets/scene.blend": "BLEND\n",
        "assets/model.blend": "BLEND\n",
        "assets/asset.glb": "GLB\n",
        "saves/existing.blend": "KEEP\n",
      },
    },
    jobs: { job1: { id: "job1", session: "other", status: "running" } },
    tasks: {},
    kv: {},
    config: {},
    assetCatalog: {},
    outputs: {},
  }
}

/** Exact positive MCP arguments for all 41 declared raw tools. */
export const BAKU_MCP_ARGUMENTS: Readonly<Record<string, Readonly<JsonObject>>> = deepFreeze({
  ba_describe: { command: "render.frame" },
  session_list: {},
  session_ping: { session: "main" },
  session_info: { session: "main" },
  session_open: { session: "main", path: "assets/scene.blend" },
  session_reset: { session: "other" },
  session_save: { session: "main", path: "saves/main.blend" },
  session_shutdown: { session: "other" },
  scene_inspect: { session: "main" },
  scene_object_inspect: { session: "main", name: "Cube" },
  scene_overlaps: { session: "main", objects: ["Cube"] },
  scene_validate: { session: "main" },
  camera_project: { session: "main", objects: ["Cube"] },
  camera_fit: { session: "main", points: [], apply: true },
  mesh_bmesh_ops: { session: "main", ops: "subdivide" },
  snapshot_save: { session: "main", name: "base" },
  snapshot_restore: { session: "main", name: "base" },
  snapshot_diff: { session: "main" },
  script_run: { session: "main", code: "ADD_OBJECT" },
  render_frame: { session: "main", path: "frame.png" },
  render_contact_sheet: { session: "main", path: "sheet.png", views: [{ label: "hero" }] },
  render_sequence: { session: "main", path: "sequence.mp4" },
  bake_physics: { session: "main", type: "CLOTH" },
  bake_clear: { session: "main" },
  asset_library: {},
  asset_load: { session: "main", path: "model.blend" },
  asset_catalog: { path: "." },
  asset_export: { session: "main", path: "model.glb" },
  asset_import: { session: "main", path: "asset.glb" },
  image_save: { session: "main", path: "image.png" },
  schema_search: { query: "render" },
  schema_describe: { name: "Image" },
  config_get: {},
  config_set: { values: { samples: 8 } },
  job_list: {},
  job_status: { job_id: "job1" },
  job_wait: { job_id: "job1" },
  job_cancel: { job_id: "job1" },
  task: { id: "task-a", title: "Review", status: "open" },
  put: { key: "note", value: { a: 1 } },
  wait: {},
})

const MUTATING_TOOLS = new Set([
  "session_open",
  "session_reset",
  "session_save",
  "camera_fit",
  "mesh_bmesh_ops",
  "snapshot_save",
  "snapshot_restore",
  "bake_physics",
  "asset_load",
  "asset_catalog",
  "asset_import",
  "config_set",
  "job_cancel",
  "task",
  "put",
  "script_run",
  "render_frame",
  "render_contact_sheet",
  "render_sequence",
  "asset_export",
  "image_save",
  "bake_clear",
  "session_shutdown",
])

/** Exact positive inputs for both plugin methods and all 41 raw MCP methods. */
export const BAKU_FIXTURE_INPUTS: Readonly<Record<string, Readonly<JsonObject>>> = deepFreeze({
  status: {},
  report: {},
  ...Object.fromEntries(Object.entries(BAKU_MCP_ARGUMENTS).map(([name, args]) => [`mcp:${name}`, args])),
})

/** Complete initial synthetic provider state, including two independent sessions and one background job. */
export const BAKU_FIXTURE_STATE: Readonly<JsonObject> = deepFreeze(initialState())

function expectedEffects(): Record<string, SyntheticExpectedEffect> {
  const shutdownBefore = initialState()
  const shutdownAfter = initialState()
  delete (shutdownAfter.sessions as JsonObject).other
  delete (shutdownAfter.jobs as JsonObject).job1
  return {
    "mcp:session_open": {
      operation: "baku.session_open",
      account: ACCOUNT,
      target: "main",
      state: {
        path: ["sessions", "main"],
        before: initialMain(),
        after: { path: "assets/scene.blend", objects: ["Cube", "Camera", "scene.blend"], snapshots: {}, bakes: [], cameraFits: 0, meshOps: 0, scripts: 0 },
      },
    },
    "mcp:session_reset": {
      operation: "baku.session_reset",
      account: ACCOUNT,
      target: "other",
      state: { path: ["sessions", "other"], before: initialOther(), after: defaultSession() },
    },
    "mcp:session_save": {
      operation: "baku.session_save",
      account: ACCOUNT,
      target: "saves/main.blend",
      state: { path: ["workspace", "files", "saves/main.blend"], after: SAVE_CONTENT },
    },
    "mcp:camera_fit": {
      operation: "baku.camera_fit",
      account: ACCOUNT,
      target: "main",
      state: { path: ["sessions", "main", "cameraFits"], before: 0, after: 1 },
    },
    "mcp:mesh_bmesh_ops": {
      operation: "baku.mesh_bmesh_ops",
      account: ACCOUNT,
      target: "main",
      state: { path: ["sessions", "main", "meshOps"], before: 0, after: 1 },
    },
    "mcp:snapshot_save": {
      operation: "baku.snapshot_save",
      account: ACCOUNT,
      target: "base",
      state: { path: ["sessions", "main", "snapshots", "base"], before: ["Cube", "Camera"], after: ["Cube", "Camera", "Scratch"] },
    },
    "mcp:snapshot_restore": {
      operation: "baku.snapshot_restore",
      account: ACCOUNT,
      target: "main",
      state: { path: ["sessions", "main", "objects"], before: ["Cube", "Camera", "Scratch"], after: ["Cube", "Camera"] },
    },
    "mcp:bake_physics": {
      operation: "baku.bake_physics",
      account: ACCOUNT,
      target: "main",
      state: { path: ["sessions", "main", "bakes"], before: ["RIGIDBODY"], after: ["RIGIDBODY", "CLOTH"] },
    },
    "mcp:asset_load": {
      operation: "baku.asset_load",
      account: ACCOUNT,
      target: "main",
      state: { path: ["sessions", "main", "objects"], before: ["Cube", "Camera", "Scratch"], after: ["Cube", "Camera", "Scratch", "model.blend"] },
    },
    "mcp:asset_catalog": {
      operation: "baku.asset_catalog",
      account: ACCOUNT,
      target: ".",
      state: { path: ["assetCatalog", "."], after: { assets: ["asset.glb", "model.blend", "scene.blend"], cataloged: true } },
    },
    "mcp:asset_import": {
      operation: "baku.asset_import",
      account: ACCOUNT,
      target: "main",
      state: { path: ["sessions", "main", "objects"], before: ["Cube", "Camera", "Scratch"], after: ["Cube", "Camera", "Scratch", "asset.glb"] },
    },
    "mcp:config_set": {
      operation: "baku.config_set",
      account: ACCOUNT,
      target: "config",
      state: { path: ["config"], before: {}, after: { samples: 8 } },
    },
    "mcp:job_cancel": {
      operation: "baku.job_cancel",
      account: ACCOUNT,
      target: "job1",
      state: { path: ["jobs", "job1", "status"], before: "running", after: "cancelled" },
    },
    "mcp:task": {
      operation: "baku.task",
      account: ACCOUNT,
      target: "task-a",
      state: { path: ["tasks", "task-a"], after: { id: "task-a", title: "Review", status: "open" } },
    },
    "mcp:put": {
      operation: "baku.put",
      account: ACCOUNT,
      target: "note",
      state: { path: ["kv", "note"], after: { a: 1 } },
    },
    "mcp:script_run": {
      operation: "baku.script_run",
      account: ACCOUNT,
      target: "main",
      state: {
        path: ["sessions", "main"],
        before: initialMain(),
        after: {
          path: null,
          objects: ["Cube", "Camera", "Scratch", "ScriptObject"],
          snapshots: { base: ["Cube", "Camera"] },
          bakes: ["RIGIDBODY"],
          cameraFits: 0,
          meshOps: 0,
          scripts: 1,
        },
      },
    },
    "mcp:render_frame": {
      operation: "baku.render_frame",
      account: ACCOUNT,
      target: "out/frame.png",
      state: { path: ["outputs", "out/frame.png"], after: { session: "main", kind: "frame" } },
    },
    "mcp:render_contact_sheet": {
      operation: "baku.render_contact_sheet",
      account: ACCOUNT,
      target: "out/sheet.png",
      state: { path: ["outputs", "out/sheet.png"], after: { session: "main", kind: "contact_sheet", views: 1 } },
    },
    "mcp:render_sequence": {
      operation: "baku.render_sequence",
      account: ACCOUNT,
      target: "out/sequence.mp4",
      state: { path: ["outputs", "out/sequence.mp4"], after: { session: "main", kind: "sequence", frames: 1 } },
    },
    "mcp:asset_export": {
      operation: "baku.asset_export",
      account: ACCOUNT,
      target: "out/model.glb",
      state: { path: ["outputs", "out/model.glb"], after: { session: "main", kind: "asset_export" } },
    },
    "mcp:image_save": {
      operation: "baku.image_save",
      account: ACCOUNT,
      target: "out/image.png",
      state: { path: ["outputs", "out/image.png"], after: { session: "main", kind: "image_save" } },
    },
    "mcp:bake_clear": {
      operation: "baku.bake_clear",
      account: ACCOUNT,
      target: "main",
      state: { path: ["sessions", "main", "bakes"], before: ["RIGIDBODY"], after: [] },
    },
    "mcp:session_shutdown": {
      operation: "baku.session_shutdown",
      account: ACCOUNT,
      target: "other",
      state: { path: [], before: shutdownBefore, after: shutdownAfter },
    },
  }
}

/** Explicit expected operation/account/target and complete target path transition for every mutating raw tool. */
export const BAKU_FIXTURE_EXPECTED_EFFECTS = deepFreeze(expectedEffects())

/** Every declared raw MCP tool with its exact classification flag and positive arguments. */
export const BAKU_FIXTURE_MCP_TOOLS: readonly SyntheticMcpTool[] = deepFreeze(
  Object.keys(BAKU_MCP_ARGUMENTS).map((name) => ({
    name,
    mutating: MUTATING_TOOLS.has(name),
    arguments: BAKU_MCP_ARGUMENTS[name] ?? {},
  })),
)

/** One OpenCode 2.6.7 MCP status shape, compatible with newer-kit `mcpStatus` controls. */
export type BakuFixtureMcpStatus =
  | { readonly status: "connected" }
  | { readonly status: "pending" }
  | { readonly status: "disabled" }
  | { readonly status: "failed"; readonly error: string }
  | { readonly status: "needs_auth"; readonly error: string }

/** Newer-kit controls kept compatible with the pinned factory; they are passed through only when supplied. */
export interface BakuFixtureControls {
  /** Plugin-specific non-secret options; authority and execution fields stay refused. */
  readonly options?: Readonly<Record<string, unknown>> | undefined
  /** Controlled MCP server status per configured server name; present for newer-kit compatibility only. */
  readonly mcpStatus?: Readonly<Record<string, BakuFixtureMcpStatus>> | undefined
}

export type BakuFixtureFactory = (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture

interface ExtendedBakuFixtureSpec extends SyntheticProviderFixtureSpec {
  readonly options?: Readonly<Record<string, unknown>> | undefined
  readonly mcpStatus?: Readonly<Record<string, BakuFixtureMcpStatus>> | undefined
}

function fixtureError(code: string, where: string, message: string): Error {
  return new Error(`${code}: ${where} ${message}. Next step: pass plain enumerable JSON data with data properties only.`)
}

function isPlainRecord(value: unknown): value is JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function ownDataEntries(value: unknown, where: string, code = "SYNTHETIC_FIXTURE_INVALID"): [string, unknown][] {
  if (!isPlainRecord(value)) throw fixtureError(code, where, "must be a plain object")
  const entries: [string, unknown][] = []
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") throw fixtureError(code, where, "must not carry symbol properties")
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined) {
      throw fixtureError(code, `${where}.${key}`, "must be a data property, not an accessor")
    }
    if (!descriptor.enumerable) throw fixtureError(code, `${where}.${key}`, "must be enumerable")
    entries.push([key, descriptor.value])
  }
  return entries
}

function cloneJsonData(
  value: unknown,
  where: string,
  code = "SYNTHETIC_FIXTURE_INVALID",
  keyCheck?: (key: string, path: string) => void,
  active = new Set<object>(),
): unknown {
  if (value === null) return null
  const kind = typeof value
  if (kind === "string" || kind === "boolean") return value
  if (kind === "number") {
    if (!Number.isFinite(value)) throw fixtureError(code, where, "must be a finite JSON number")
    return value
  }
  if (kind !== "object") throw fixtureError(code, where, "must be JSON data")
  if (active.has(value as object)) throw fixtureError(code, where, "must not be cyclic")
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) throw fixtureError(code, where, "must be a plain array")
    const length = value.length
    for (const key of Reflect.ownKeys(value)) {
      if (key === "length") continue
      if (typeof key !== "string" || !/^(0|[1-9][0-9]*)$/.test(key)) throw fixtureError(code, where, "has an unexpected array property")
      const index = Number(key)
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (index >= length || descriptor === undefined || !("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined || !descriptor.enumerable) {
        throw fixtureError(code, `${where}[${index}]`, "must be an enumerable data element")
      }
    }
    active.add(value as object)
    const result: unknown[] = []
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (descriptor === undefined) throw fixtureError(code, `${where}[${index}]`, "must not be a sparse hole")
      if (!("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined || !descriptor.enumerable) {
        throw fixtureError(code, `${where}[${index}]`, "must be an enumerable data element")
      }
      result.push(cloneJsonData(descriptor.value, `${where}[${index}]`, code, keyCheck, active))
    }
    active.delete(value as object)
    return result
  }
  if (!isPlainRecord(value)) throw fixtureError(code, where, "must be a plain object")
  active.add(value)
  const result: JsonObject = {}
  for (const [key, item] of ownDataEntries(value, where, code)) {
    if (FORBIDDEN_KEYS.has(key)) throw fixtureError(code, `${where}.${key}`, "is a forbidden key")
    keyCheck?.(key, `${where}.${key}`)
    Object.defineProperty(result, key, {
      value: cloneJsonData(item, `${where}.${key}`, code, keyCheck, active),
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  active.delete(value)
  return result
}

function checkOptions(value: unknown, where: string): JsonObject {
  if (!isPlainRecord(value)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${where} must be an object`)
  return cloneJsonData(value, where, "SYNTHETIC_FIXTURE_INVALID", (key, path) => {
    if (RESERVED_OPTIONS.has(key)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${path} is reserved and cannot be supplied by the fixture`)
  }) as JsonObject
}

function checkMcpStatus(value: unknown): Record<string, BakuFixtureMcpStatus> {
  if (!isPlainRecord(value)) throw new Error("SYNTHETIC_FIXTURE_INVALID: mcpStatus must be a map")
  const result: Record<string, BakuFixtureMcpStatus> = {}
  for (const [name, statusValue] of ownDataEntries(value, "mcpStatus")) {
    if (FORBIDDEN_KEYS.has(name)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} is a forbidden key`)
    if (!isPlainRecord(statusValue)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} must be an object`)
    const fields = new Map(ownDataEntries(statusValue, `mcpStatus.${name}`))
    for (const key of fields.keys()) {
      if (FORBIDDEN_KEYS.has(key)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name}.${key} is a forbidden key`)
      if (key !== "status" && key !== "error") throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} carries an unexpected field`)
    }
    const kind = fields.get("status")
    if (kind !== "connected" && kind !== "pending" && kind !== "disabled" && kind !== "failed" && kind !== "needs_auth") {
      throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name}.status is invalid`)
    }
    if (kind === "failed" || kind === "needs_auth") {
      const error = fields.get("error")
      if (typeof error !== "string" || error.trim() === "") throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name}.error is required`)
      result[name] = { status: kind, error }
    } else {
      if (fields.size !== 1) throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} must carry only status`)
      result[name] = { status: kind }
    }
  }
  return result
}

function checkControls(controls: unknown): { readonly options?: JsonObject; readonly mcpStatus?: Record<string, BakuFixtureMcpStatus> } {
  if (!isPlainRecord(controls)) throw new Error("SYNTHETIC_FIXTURE_INVALID: the fixture controls must be an object")
  let options: JsonObject | undefined
  let mcpStatus: Record<string, BakuFixtureMcpStatus> | undefined
  for (const [key, item] of ownDataEntries(controls, "controls")) {
    if (key !== "options" && key !== "mcpStatus") throw new Error(`SYNTHETIC_FIXTURE_INVALID: controls has unknown field ${key}`)
    if (item === undefined) continue
    if (key === "options") options = checkOptions(item, "options")
    else mcpStatus = checkMcpStatus(item)
  }
  return {
    ...(options === undefined ? {} : { options }),
    ...(mcpStatus === undefined ? {} : { mcpStatus }),
  }
}

const ASK_ACTIONS = new Set<string>([
  "baku.status",
  "baku.report",
  ...Object.keys(BAKU_MCP_ARGUMENTS).map((name) => `baku_${name}`),
])

/**
 * The deterministic fake person's answer to a Baku permission ask: a refusal probe denies and every other valid probe
 * approves. Foreign actions and malformed asks are refused rather than silently approved.
 */
export function bakuAnswerAsk(ask: SyntheticAsk): SyntheticAskDecision {
  if (!plain(ask)) throw new Error("INPUT_INVALID: a permission ask must be an object. Next step: pass a Baku permission ask.")
  for (const key of Object.keys(ask)) {
    if (key !== "action" && key !== "resources" && key !== "probe") {
      throw new Error(`INPUT_INVALID: a Baku ask does not accept field ${key}. Next step: pass only action, resources and probe.`)
    }
  }
  const action = ask.action
  if (typeof action !== "string" || !ASK_ACTIONS.has(action)) {
    throw new Error(`INPUT_INVALID: the Baku fixture answers only declared baku actions, not ${String(action)}. Next step: ask a declared Baku action.`)
  }
  const resources = ask.resources
  if (!Array.isArray(resources) || resources.length !== 1 || resources[0] !== "*") {
    throw new Error('INPUT_INVALID: a Baku ask must target only the wildcard resource ["*"]. Next step: fix the permission ask action and resource.')
  }
  const probe = ask.probe
  if (typeof probe !== "string" || !ASK_PROBES.has(probe)) {
    throw new Error(`INPUT_INVALID: the Baku fixture has no ask probe ${JSON.stringify(probe)}. Next step: use a declared ask probe.`)
  }
  return probe === "refusal" ? "deny" : "approve"
}

/**
 * Fail-closed synthetic network adapter: Baku capability methods never call a provider or the network, so any fetch is
 * an unexpected attempt. It throws before touching state or recording an effect.
 */
export function bakuFixtureFetch(request: SyntheticFetchRequest, context: SyntheticProviderContext): SyntheticFetchResponse {
  if (!plain(request) || typeof request.method !== "string" || request.method.trim() === "" || typeof request.url !== "string" || request.url.trim() === "") {
    throw new Error("SYNTHETIC_FIXTURE_INVALID: the Baku fetch adapter needs a request with method and url. Next step: pass a fetch request.")
  }
  if (!plain(context) || typeof context.recordEffect !== "function" || !plain(context.state)) {
    throw new Error("SYNTHETIC_FIXTURE_INVALID: the Baku fetch adapter needs a fixture context. Next step: pass the conformance context.")
  }
  throw new Error(
    `UNAVAILABLE: the Baku capability fixture allows no network request (${request.method} ${request.url}). Next step: Baku capability methods stay local and offline; use the local tool outside this fixture.`,
  )
}

function validateContext(context: SyntheticProviderContext): JsonObject {
  if (!plain(context) || !plain(context.state) || typeof context.recordEffect !== "function" || !plain(context.credentials)) {
    throw new Error("SYNTHETIC_FIXTURE_INVALID: the Baku MCP adapter needs a fixture context with state, credentials and recordEffect. Next step: pass the conformance context.")
  }
  if (context.account !== undefined) {
    throw fail("ACCOUNT_UNKNOWN", `Baku has no account ${JSON.stringify(context.account)}`, "Leave account unset; Baku is a local account-free plugin.")
  }
  return context.state
}

function validateCall(call: SyntheticMcpCall): { tool: string; args: JsonObject } {
  if (!plain(call)) throw new Error("SYNTHETIC_FIXTURE_INVALID: the Baku MCP adapter needs a call object. Next step: pass a synthetic MCP call.")
  for (const key of Object.keys(call)) {
    if (key !== "server" && key !== "tool" && key !== "arguments" && key !== "account") {
      throw fail("INPUT_INVALID", `the Baku MCP call does not accept field ${JSON.stringify(key)}`, "Pass only server, tool, arguments and no account.")
    }
  }
  if (call.server !== manifest.plugin.name) {
    throw fail("INPUT_INVALID", `the Baku fixture accepts only server ${JSON.stringify(manifest.plugin.name)}, not ${JSON.stringify(call.server)}`, "Call the baku server.")
  }
  if (call.account !== undefined) {
    throw fail("ACCOUNT_UNKNOWN", `Baku has no account ${JSON.stringify(call.account)}`, "Leave account unset; Baku is a local account-free plugin.")
  }
  const tool = call.tool
  if (typeof tool !== "string" || !Object.hasOwn(BAKU_MCP_ARGUMENTS, tool)) {
    throw fail("UNKNOWN_TOOL", `Baku has no synthetic tool named ${JSON.stringify(tool)}`, "Use one of the 41 declared ba mcp tool names.")
  }
  const args = call.arguments
  if (!plain(args)) throw fail("INPUT_INVALID", `${tool} arguments must be an object`, "Pass the exact synthetic arguments object.")
  return { tool, args }
}

function recordMutation(context: SyntheticProviderContext, tool: string, target: string): void {
  context.recordEffect({ operation: `baku.${tool}`, account: ACCOUNT, target })
}

function callReadOrMutate(tool: string, args: JsonObject, state: JsonObject, context: SyntheticProviderContext): unknown {
  switch (tool) {
    case "ba_describe": {
      checkArgs(tool, args, ["command"])
      const command = stringArg(args, "command")
      return { command, description: "synthetic Baku command" }
    }
    case "session_list": {
      checkArgs(tool, args, [])
      const sessions = stateSessions(state)
      return {
        sessions: Object.keys(sessions)
          .sort()
          .map((name) => {
            const session = sessions[name]
            const objects = plain(session) && Array.isArray(session.objects) ? session.objects : []
            return { session: name, objects: objects.length }
          }),
      }
    }
    case "session_ping": {
      checkArgs(tool, args, ["session"])
      const name = sessionNameArg(args)
      stateSession(state, name)
      return { ok: true, session: name, blender_version: "5.3.0", gpu: { enabled: false, backend: "NONE", cycles_device: "CPU" } }
    }
    case "session_info": {
      checkArgs(tool, args, ["session"])
      const name = sessionNameArg(args)
      const session = stateSession(state, name)
      return {
        session: name,
        objects: (session.objects as unknown[]).length,
        snapshots: Object.keys(session.snapshots as JsonObject).sort(),
        bakes: [...(session.bakes as string[])],
        script_runs: session.scripts,
      }
    }
    case "scene_inspect": {
      checkArgs(tool, args, ["session"])
      const name = sessionNameArg(args)
      const session = stateSession(state, name)
      const objects = clone(session.objects as string[])
      return { session: name, objects, count: objects.length }
    }
    case "scene_object_inspect": {
      checkArgs(tool, args, ["session", "name"])
      const name = sessionNameArg(args)
      const object = stringArg(args, "name")
      const session = stateSession(state, name)
      if (!(session.objects as string[]).includes(object)) {
        throw fail("OBJECT_NOT_FOUND", `no object named ${JSON.stringify(object)} in session ${name}`, "Call scene_inspect to list object names.")
      }
      return { session: name, object: { name: object } }
    }
    case "scene_overlaps": {
      checkArgs(tool, args, ["session", "objects"])
      const name = sessionNameArg(args)
      const objects = stringArrayArg(args, "objects")
      stateSession(state, name)
      return { session: name, overlaps: [], objects }
    }
    case "scene_validate": {
      checkArgs(tool, args, ["session", "targets"], ["session"])
      const name = sessionNameArg(args)
      const targets = Object.hasOwn(args, "targets") ? stringArrayArg(args, "targets") : []
      stateSession(state, name)
      return { session: name, valid: true, targets, problems: [] }
    }
    case "camera_project": {
      checkArgs(tool, args, ["session", "objects", "occlusion"], ["session", "objects"])
      const name = sessionNameArg(args)
      stringArrayArg(args, "objects")
      const occlusion = Object.hasOwn(args, "occlusion") ? booleanArg(args, "occlusion") : false
      stateSession(state, name)
      return { session: name, points: [], occlusion }
    }
    case "snapshot_diff": {
      checkArgs(tool, args, ["session"])
      const name = sessionNameArg(args)
      stateSession(state, name)
      return { session: name, added: [], removed: [], changed: [] }
    }
    case "asset_library": {
      checkArgs(tool, args, ["path"], [])
      const path = optionalStringArg(args, "path")
      if (path === undefined) return { assets: assetNames(state) }
      const prefix = safeRelativePath(path, "path", true)
      if (!assetDirectories(state).has(prefix)) {
        throw fail("INPUT_INVALID", `the synthetic asset library directory ${JSON.stringify(prefix)} does not exist`, "Pass an existing directory under assets/.")
      }
      return { assets: assetNames(state, prefix) }
    }
    case "schema_search": {
      checkArgs(tool, args, ["query"])
      const query = stringArg(args, "query")
      return { results: [], query }
    }
    case "schema_describe": {
      checkArgs(tool, args, ["name"])
      const name = stringArg(args, "name")
      return { name, schema: { type: "object" } }
    }
    case "config_get": {
      checkArgs(tool, args, [])
      return { config: clone(stateConfig(state)) }
    }
    case "job_list": {
      checkArgs(tool, args, [])
      const jobs = stateJobs(state)
      return {
        jobs: Object.keys(jobs)
          .sort()
          .map((id) => {
            const job = jobs[id]
            if (!plain(job)) throw fail("SYNTHETIC_FIXTURE_INVALID", `job ${id} is malformed`, "Start from BAKU_FIXTURE_STATE.")
            return { job_id: job.id, session: job.session, status: job.status }
          }),
      }
    }
    case "job_status":
    case "job_wait": {
      checkArgs(tool, args, ["job_id"])
      const jobId = stringArg(args, "job_id")
      const jobs = stateJobs(state)
      if (!Object.hasOwn(jobs, jobId)) throw fail("JOB_NOT_FOUND", `no synthetic job named ${JSON.stringify(jobId)}`, "Call job_list to list known jobs.")
      const job = jobs[jobId]
      if (!plain(job)) throw fail("SYNTHETIC_FIXTURE_INVALID", `the synthetic job ${JSON.stringify(jobId)} is malformed`, "Start from BAKU_FIXTURE_STATE.")
      return { job_id: job.id, session: job.session, status: job.status }
    }
    case "wait": {
      checkArgs(tool, args, [])
      const tasks = stateTasks(state)
      return { tasks: Object.keys(tasks).sort().map((id) => clone(tasks[id])) }
    }
    case "session_open": {
      checkArgs(tool, args, ["session", "path"])
      const name = sessionNameArg(args)
      const path = rootFilePath(args, "path")
      const files = stateWorkspaceFiles(state)
      if (typeof files[path] !== "string") throw fail("INPUT_INVALID", `the synthetic .blend file ${JSON.stringify(path)} does not exist`, "Open an existing file under the synthetic workspace.")
      const session: JsonObject = {
        path,
        objects: ["Cube", "Camera", basename(path)],
        snapshots: {},
        bakes: [],
        cameraFits: 0,
        meshOps: 0,
        scripts: 0,
      }
      stateSessions(state)[name] = session
      recordMutation(context, tool, name)
      return { session: name, opened: true, path }
    }
    case "session_reset": {
      checkArgs(tool, args, ["session"])
      const name = sessionNameArg(args)
      stateSessions(state)[name] = defaultSession()
      recordMutation(context, tool, name)
      return { session: name, reset: true }
    }
    case "session_save": {
      checkArgs(tool, args, ["session", "path"])
      const name = sessionNameArg(args)
      stateSession(state, name)
      const path = rootFilePath(args, "path")
      const files = stateWorkspaceFiles(state)
      if (Object.hasOwn(files, path) || workspaceDirectories(state).has(path)) {
        throw fail("PATH_EXISTS", `the synthetic save target ${JSON.stringify(path)} already exists`, "Choose a new path; session_save does not overwrite existing files.")
      }
      files[path] = SAVE_CONTENT
      recordMutation(context, tool, path)
      return { session: name, path, bytes: SAVE_BYTES }
    }
    case "session_shutdown": {
      checkArgs(tool, args, ["session"])
      const name = sessionNameArg(args)
      stateSession(state, name)
      const jobs = stateJobs(state)
      for (const [id, job] of Object.entries(jobs)) {
        if (plain(job) && job.session === name) delete jobs[id]
      }
      delete stateSessions(state)[name]
      recordMutation(context, tool, name)
      return { session: name, shutdown: true }
    }
    case "camera_fit": {
      checkArgs(tool, args, ["session", "points", "apply"], ["session", "points"])
      const name = sessionNameArg(args)
      validateCameraPoints(args.points)
      const apply = Object.hasOwn(args, "apply") ? booleanArg(args, "apply") : false
      const session = stateSession(state, name)
      session.cameraFits = Number(session.cameraFits ?? 0) + 1
      recordMutation(context, tool, name)
      return { session: name, applied: apply, fits: session.cameraFits }
    }
    case "mesh_bmesh_ops": {
      checkArgs(tool, args, ["session", "ops"])
      const name = sessionNameArg(args)
      const ops = stringArg(args, "ops")
      const session = stateSession(state, name)
      session.meshOps = Number(session.meshOps ?? 0) + 1
      recordMutation(context, tool, name)
      return { session: name, ops, mesh_ops: session.meshOps }
    }
    case "snapshot_save": {
      checkArgs(tool, args, ["session", "name"], ["session"])
      const name = sessionNameArg(args)
      const snapshot = Object.hasOwn(args, "name") ? stringArg(args, "name") : `snapshot${Object.keys(stateSession(state, name).snapshots as JsonObject).length + 1}`
      const session = stateSession(state, name)
      const snapshots = session.snapshots as JsonObject
      if (FORBIDDEN_KEYS.has(snapshot)) throw fail("INPUT_INVALID", `snapshot name ${JSON.stringify(snapshot)} is forbidden`, "Choose a normal snapshot name.")
      snapshots[snapshot] = clone(session.objects as string[])
      recordMutation(context, tool, snapshot)
      return { session: name, snapshot }
    }
    case "snapshot_restore": {
      checkArgs(tool, args, ["session", "name"])
      const name = sessionNameArg(args)
      const snapshot = stringArg(args, "name")
      const session = stateSession(state, name)
      const snapshots = session.snapshots as JsonObject
      if (!Object.hasOwn(snapshots, snapshot)) throw fail("INPUT_INVALID", `no snapshot named ${JSON.stringify(snapshot)} in session ${name}`, "Call snapshot_save or snapshot_diff first.")
      session.objects = clone(snapshots[snapshot] as string[])
      recordMutation(context, tool, name)
      return { session: name, snapshot, restored: true }
    }
    case "script_run": {
      checkArgs(tool, args, ["session", "code"], ["session", "code"])
      const name = sessionNameArg(args)
      const code = stringArg(args, "code")
      if (code !== "ADD_OBJECT") {
        throw fail("INPUT_INVALID", `script_run accepts only the exact synthetic code ADD_OBJECT, not ${JSON.stringify(code)}`, 'Pass {"session":"main","code":"ADD_OBJECT"}.')
      }
      const session = stateSession(state, name)
      const objects = session.objects as string[]
      if (!objects.includes("ScriptObject")) objects.push("ScriptObject")
      session.scripts = Number(session.scripts ?? 0) + 1
      recordMutation(context, tool, name)
      return { session: name, script_runs: session.scripts, objects: objects.length, rolled_back: false }
    }
    case "render_frame": {
      checkArgs(tool, args, ["session", "path"])
      const name = sessionNameArg(args)
      stateSession(state, name)
      const destination = outputDestination(stringArg(args, "path"))
      stateOutputs(state)[destination] = { session: name, kind: "frame" }
      recordMutation(context, tool, destination)
      return { session: name, path: destination, kind: "frame" }
    }
    case "render_contact_sheet": {
      checkArgs(tool, args, ["session", "path", "views"])
      const name = sessionNameArg(args)
      const destination = outputDestination(stringArg(args, "path"))
      const views = validateContactSheetViews(args.views)
      stateSession(state, name)
      stateOutputs(state)[destination] = { session: name, kind: "contact_sheet", views }
      recordMutation(context, tool, destination)
      return { session: name, path: destination, kind: "contact_sheet", views }
    }
    case "render_sequence": {
      checkArgs(tool, args, ["session", "path"])
      const name = sessionNameArg(args)
      stateSession(state, name)
      const destination = outputDestination(stringArg(args, "path"))
      stateOutputs(state)[destination] = { session: name, kind: "sequence", frames: 1 }
      recordMutation(context, tool, destination)
      return { session: name, path: destination, kind: "sequence", frames: 1 }
    }
    case "bake_physics": {
      checkArgs(tool, args, ["session", "type"])
      const name = sessionNameArg(args)
      const type = stringArg(args, "type")
      const session = stateSession(state, name)
      const bakes = [...(session.bakes as string[]), type]
      session.bakes = bakes
      recordMutation(context, tool, name)
      return { session: name, type, bakes: [...bakes] }
    }
    case "bake_clear": {
      checkArgs(tool, args, ["session"])
      const name = sessionNameArg(args)
      const session = stateSession(state, name)
      const cleared = (session.bakes as string[]).length
      session.bakes = []
      recordMutation(context, tool, name)
      return { session: name, cleared }
    }
    case "asset_catalog": {
      checkArgs(tool, args, ["path"])
      const path = safeRelativePath(stringArg(args, "path"), "path", true)
      if (!assetDirectories(state).has(path)) {
        throw fail("INPUT_INVALID", `the synthetic asset catalog directory ${JSON.stringify(path)} does not exist`, "Pass an existing directory under assets/.")
      }
      const assets = assetNames(state, path)
      stateAssetCatalog(state)[path] = { assets, cataloged: true }
      recordMutation(context, tool, path)
      return { assets: [...assets], cataloged: true }
    }
    case "asset_load": {
      checkArgs(tool, args, ["session", "path"])
      const name = sessionNameArg(args)
      const session = stateSession(state, name)
      const path = stringArg(args, "path")
      const key = assetFilePath(path)
      if (typeof stateWorkspaceFiles(state)[key] !== "string") throw fail("INPUT_INVALID", `the synthetic asset ${JSON.stringify(key)} does not exist`, "Pass an existing file under assets/.")
      const objects = session.objects as string[]
      objects.push(basename(path))
      recordMutation(context, tool, name)
      return { session: name, path: key, objects: objects.length }
    }
    case "asset_export": {
      checkArgs(tool, args, ["session", "path"])
      const name = sessionNameArg(args)
      stateSession(state, name)
      const destination = outputDestination(stringArg(args, "path"))
      stateOutputs(state)[destination] = { session: name, kind: "asset_export" }
      recordMutation(context, tool, destination)
      return { session: name, path: destination, kind: "asset_export" }
    }
    case "asset_import": {
      checkArgs(tool, args, ["session", "path"])
      const name = sessionNameArg(args)
      const session = stateSession(state, name)
      const path = stringArg(args, "path")
      const key = assetFilePath(path)
      if (typeof stateWorkspaceFiles(state)[key] !== "string") throw fail("INPUT_INVALID", `the synthetic asset ${JSON.stringify(key)} does not exist`, "Pass an existing file under assets/.")
      const objects = session.objects as string[]
      objects.push(basename(path))
      recordMutation(context, tool, name)
      return { session: name, path: key, objects: objects.length }
    }
    case "image_save": {
      checkArgs(tool, args, ["session", "path"])
      const name = sessionNameArg(args)
      stateSession(state, name)
      const destination = outputDestination(stringArg(args, "path"))
      stateOutputs(state)[destination] = { session: name, kind: "image_save" }
      recordMutation(context, tool, destination)
      return { session: name, path: destination, kind: "image_save" }
    }
    case "config_set": {
      checkArgs(tool, args, ["values"])
      const values = args.values
      if (!isPlainRecord(values)) throw fail("INPUT_INVALID", "values must be a non-empty object", "Pass one or more configuration values.")
      const cloned = cloneJsonData(values, "config_set.values", "INPUT_INVALID") as JsonObject
      const keys = Object.keys(cloned)
      if (keys.length === 0) throw fail("INPUT_INVALID", "values must be a non-empty object", "Pass one or more configuration values.")
      for (const key of keys) {
        if (key.trim() === "" || FORBIDDEN_KEYS.has(key)) throw fail("INPUT_INVALID", `config key ${JSON.stringify(key)} is invalid`, "Pass clean configuration keys.")
      }
      const config = stateConfig(state)
      for (const key of keys) config[key] = cloned[key]
      recordMutation(context, tool, "config")
      return { config: clone(config) }
    }
    case "job_cancel": {
      checkArgs(tool, args, ["job_id"])
      const jobId = stringArg(args, "job_id")
      const jobs = stateJobs(state)
      if (!Object.hasOwn(jobs, jobId)) throw fail("JOB_NOT_FOUND", `no synthetic job named ${JSON.stringify(jobId)}`, "Call job_list to list known jobs.")
      const job = jobs[jobId]
      if (!plain(job)) throw fail("SYNTHETIC_FIXTURE_INVALID", `the synthetic job ${JSON.stringify(jobId)} is malformed`, "Start from BAKU_FIXTURE_STATE.")
      if (job.status === "running") {
        job.status = "cancelled"
        recordMutation(context, tool, jobId)
        return { job_id: jobId, status: "cancelled", cancelled: true }
      }
      return { job_id: jobId, status: job.status, cancelled: false }
    }
    case "task": {
      checkArgs(tool, args, ["id", "title", "status"])
      const id = stringArg(args, "id")
      const title = stringArg(args, "title")
      const status = stringArg(args, "status")
      if (FORBIDDEN_KEYS.has(id)) throw fail("INPUT_INVALID", `task id ${JSON.stringify(id)} is forbidden`, "Choose a normal task id.")
      const task = { id, title, status }
      stateTasks(state)[id] = task
      recordMutation(context, tool, id)
      return { task: clone(task) }
    }
    case "put": {
      checkArgs(tool, args, ["key", "value"])
      const key = stringArg(args, "key")
      if (FORBIDDEN_KEYS.has(key)) throw fail("INPUT_INVALID", `key ${JSON.stringify(key)} is forbidden`, "Choose a normal key.")
      if (!Object.hasOwn(args, "value") || args.value === undefined) throw fail("INPUT_INVALID", "put requires a JSON value", "Pass value.")
      const value = cloneJsonData(args.value, "put.value", "INPUT_INVALID")
      stateKv(state)[key] = value
      recordMutation(context, tool, key)
      return { key, stored: true }
    }
    default:
      throw fail("UNKNOWN_TOOL", `Baku has no synthetic tool named ${JSON.stringify(tool)}`, "Use one of the 41 declared ba mcp tool names.")
  }
}

/**
 * Strict synthetic MCP backend: validates the actual transport, server, account, tool and exact arguments before
 * changing one independent state path, then derives the effect operation and target from that tool, arguments, state
 * and destination. It never reads expectedEffects and never mutates its caller's call or arguments object.
 */
export function bakuMcpCall(call: SyntheticMcpCall, context: SyntheticProviderContext): unknown {
  const state = validateContext(context)
  const { tool, args } = validateCall(call)
  return callReadOrMutate(tool, args, state, context)
}

function invalidReturned(where: string, message: string): Error {
  return new Error(`SYNTHETIC_FIXTURE_INVALID: ${where} ${message}. Next step: return the exact recursively frozen public fixture from the supplied factory without accessors or extra fields.`)
}

function validateFrozenTree(actual: unknown, expected: unknown, where: string, active: Set<object>): void {
  if (expected === null || typeof expected !== "object") {
    if (typeof expected === "number") {
      if (typeof actual !== "number" || !Object.is(actual, expected)) throw invalidReturned(where, "does not match the independent fixture reference")
      return
    }
    if (actual !== expected) throw invalidReturned(where, "does not match the independent fixture reference")
    return
  }
  if (typeof actual !== "object" || actual === null) throw invalidReturned(where, "must be a frozen object or array")
  if (active.has(actual)) throw invalidReturned(where, "must not be cyclic")
  if (!Object.isFrozen(actual)) throw invalidReturned(where, "must be recursively frozen")
  const expectedArray = Array.isArray(expected)
  if (expectedArray) {
    if (!Array.isArray(actual) || Object.getPrototypeOf(actual) !== Array.prototype) throw invalidReturned(where, "must be a frozen plain array")
    const expectedLength = expected.length
    const keys = Reflect.ownKeys(actual)
    if (keys.some((key) => typeof key !== "string")) throw invalidReturned(where, "must not carry symbol properties")
    const expectedKeys = new Set([...Array.from({ length: expectedLength }, (_, index) => String(index)), "length"])
    if (keys.length !== expectedKeys.size || keys.some((key) => !expectedKeys.has(key as string))) throw invalidReturned(where, "must have the exact expected array keys")
    const lengthDescriptor = Object.getOwnPropertyDescriptor(actual, "length")
    if (lengthDescriptor === undefined || !("value" in lengthDescriptor) || lengthDescriptor.value !== expectedLength || lengthDescriptor.writable || lengthDescriptor.configurable || lengthDescriptor.enumerable) {
      throw invalidReturned(`${where}.length`, "must be a frozen non-enumerable array length")
    }
    active.add(actual)
    for (let index = 0; index < expectedLength; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(actual, String(index))
      if (descriptor === undefined || !("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined || descriptor.configurable || descriptor.writable || !descriptor.enumerable) {
        throw invalidReturned(`${where}[${index}]`, "must be an enumerable frozen data element")
      }
      validateFrozenTree(descriptor.value, expected[index], `${where}[${index}]`, active)
    }
    active.delete(actual)
    return
  }
  if (Array.isArray(actual)) throw invalidReturned(where, "must be a frozen plain object")
  const prototype = Object.getPrototypeOf(actual)
  if (prototype !== Object.prototype && prototype !== null) throw invalidReturned(where, "must be a frozen plain object")
  const expectedRecord = expected as JsonObject
  const expectedKeys = Object.keys(expectedRecord)
  const keys = Reflect.ownKeys(actual)
  if (keys.some((key) => typeof key !== "string")) throw invalidReturned(where, "must not carry symbol properties")
  const keySet = new Set(keys as string[])
  if (keys.length !== expectedKeys.length || expectedKeys.some((key) => !keySet.has(key))) throw invalidReturned(where, "must have the exact expected own keys")
  active.add(actual)
  for (const key of expectedKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(actual, key)
    if (descriptor === undefined || !("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined || descriptor.configurable || descriptor.writable || !descriptor.enumerable) {
      throw invalidReturned(`${where}.${key}`, "must be an enumerable frozen data property")
    }
    validateFrozenTree(descriptor.value, expectedRecord[key], `${where}.${key}`, active)
  }
  active.delete(actual)
}

function validateReturnedFixture(
  value: unknown,
  expectedCore: JsonObject,
  capturedOptions: JsonObject | undefined,
  capturedMcpStatus: JsonObject | undefined,
): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalidReturned("the factory result", "must be a frozen plain fixture object")
  if (!Object.isFrozen(value)) throw invalidReturned("the factory result", "must be frozen")
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) throw invalidReturned("the factory result", "must be a plain object")
  const keys = Reflect.ownKeys(value)
  if (keys.some((key) => typeof key !== "string")) throw invalidReturned("the factory result", "must not carry symbol properties")
  const coreKeys = Object.keys(expectedCore)
  const actualKeys = new Set(keys as string[])
  for (const key of coreKeys) if (!actualKeys.has(key)) throw invalidReturned("the factory result", `is missing ${key}`)
  for (const key of actualKeys) {
    if (!coreKeys.includes(key) && key !== "options" && key !== "mcpStatus") throw invalidReturned("the factory result", `carries unexpected field ${key}`)
  }
  const active = new Set<object>()
  for (const key of coreKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined || descriptor.configurable || descriptor.writable || !descriptor.enumerable) {
      throw invalidReturned(`the factory result.${key}`, "must be an enumerable frozen data property")
    }
    validateFrozenTree(descriptor.value, expectedCore[key], `fixture.${key}`, active)
  }
  for (const [key, captured] of [
    ["options", capturedOptions],
    ["mcpStatus", capturedMcpStatus],
  ] as const) {
    const hasProperty = actualKeys.has(key)
    if (captured !== undefined) {
      if (!hasProperty) throw invalidReturned(`the factory result.${key}`, `ignored the opt-in ${key}`)
    } else if (!hasProperty) {
      continue
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !("value" in descriptor) || descriptor.get !== undefined || descriptor.set !== undefined || descriptor.configurable || descriptor.writable || !descriptor.enumerable) {
      throw invalidReturned(`the factory result.${key}`, "must be an enumerable frozen data property")
    }
    validateFrozenTree(descriptor.value, captured === undefined ? {} : captured, `fixture.${key}`, active)
  }
}

/**
 * Build the exact fixture with any public syntheticProviderFixture factory. Passing a newer contract's factory lets a
 * separate runConformance exercise this same fixture without changing the repository's pinned dependency. Newer-kit
 * `options` and `mcpStatus` controls are opt-in: no authority options are added by default.
 */
export function createFixture(options?: BakuFixtureControls): SyntheticProviderFixture
export function createFixture(factory?: BakuFixtureFactory, controls?: BakuFixtureControls): SyntheticProviderFixture
export function createFixture(
  factoryOrControls: BakuFixtureFactory | BakuFixtureControls = syntheticProviderFixture,
  maybeControls: BakuFixtureControls = {},
): SyntheticProviderFixture {
  const factory = typeof factoryOrControls === "function" ? factoryOrControls : syntheticProviderFixture
  const controls = checkControls(typeof factoryOrControls === "function" ? maybeControls : factoryOrControls)
  const capturedOptions = controls.options === undefined ? undefined : (deepFreeze(controls.options) as JsonObject)
  const capturedMcpStatus = controls.mcpStatus === undefined ? undefined : deepFreeze(controls.mcpStatus)
  const spec: ExtendedBakuFixtureSpec = {
    plugin: manifest.plugin.name,
    accounts: [],
    state: clone(BAKU_FIXTURE_STATE),
    inputs: clone(BAKU_FIXTURE_INPUTS) as Record<string, Record<string, unknown>>,
    expectedEffects: clone(BAKU_FIXTURE_EXPECTED_EFFECTS),
    answerAsk: bakuAnswerAsk,
    fetch: bakuFixtureFetch,
    mcp: {
      tools: clone(BAKU_FIXTURE_MCP_TOOLS) as SyntheticMcpTool[],
      call: bakuMcpCall,
    },
    ...(capturedOptions === undefined ? {} : { options: capturedOptions }),
    ...(capturedMcpStatus === undefined ? {} : { mcpStatus: capturedMcpStatus }),
  }
  const expectedCore = deepFreeze({
    kind: "synthetic-provider-fixture",
    plugin: spec.plugin,
    accounts: clone(spec.accounts),
    state: clone(spec.state),
    inputs: clone(spec.inputs),
    expectedEffects: clone(spec.expectedEffects),
  })
  const returned: unknown = factory(spec as SyntheticProviderFixtureSpec)
  validateReturnedFixture(returned, expectedCore, capturedOptions, capturedMcpStatus)
  return returned as SyntheticProviderFixture
}

/** The trusted programmatic fixture, consumable by the public conformance surface. */
export const bakuSyntheticFixture: SyntheticProviderFixture = createFixture()
