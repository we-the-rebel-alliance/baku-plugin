#!/usr/bin/env node
// Synthetic Baku CLI and MCP double for deterministic tests. It never starts Blender, never contacts the network and
// writes only inside the configured scratch root. The tool catalogue comes from live-tools.json; scene, session, path
// scope, job and file behaviour is an independent oracle written for the tests.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const liveTools = JSON.parse(readFileSync(join(here, "live-tools.json"), "utf8")).tools
// The recorded catalogue marks some local disk writers read-only because they leave the scene untouched. The
// synthetic double advertises their real local effect, so callers cannot mistake exports for reads.
const LOCAL_OUTPUT_TOOLS = new Set(["asset_catalog", "asset_export", "image_save", "render_contact_sheet", "render_frame", "render_sequence"])
const syntheticReadOnly = new Set(liveTools.filter((entry) => entry.readOnly && !LOCAL_OUTPUT_TOOLS.has(entry.name)).map((entry) => entry.name))
const args = process.argv.slice(2)

const sessionFlag = (() => {
  const index = args.indexOf("--session")
  return index >= 0 && args[index + 1] ? args[index + 1] : "main"
})()

const stateDir = process.env.BAKU_RUNTIME_DIR || process.env.BAKU_FAKE_STATE_DIR || join(tmpdir(), "baku-fake-state")
const stateFile = join(stateDir, "state.json")
const controlFile = join(stateDir, "control.json")
const callsFile = join(stateDir, "calls.jsonl")

function recordRawCall(message) {
  try {
    mkdirSync(stateDir, { recursive: true })
    appendFileSync(callsFile, `${JSON.stringify(message)}\n`)
  } catch {
    // Raw-call observation must never change the synthetic tool result.
  }
}

function recordCliAttempt(argv) {
  try {
    mkdirSync(stateDir, { recursive: true })
    appendFileSync(callsFile, `${JSON.stringify({ cli: [...argv] })}\n`)
  } catch {
    // CLI-attempt observation must never change the synthetic command result.
  }
}

function readControl() {
  try {
    const parsed = JSON.parse(readFileSync(controlFile, "utf8"))
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function scratchRoot() {
  const control = readControl()
  return resolve(typeof control.root === "string" && control.root !== "" ? control.root : process.env.BAKU_FAKE_ROOT || join(stateDir, "workspace"))
}

function emptyState() {
  return { nextId: 0, dispatches: {}, sessions: {}, jobs: {}, tasks: {}, kv: {}, config: {}, assetCatalog: [], requests: {} }
}

function loadState() {
  try {
    const parsed = JSON.parse(readFileSync(stateFile, "utf8"))
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return emptyState()
    return { ...emptyState(), ...parsed }
  } catch {
    return emptyState()
  }
}

function saveState(state) {
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`)
}

function errorText(code, message, nextStep) {
  return `${code}: ${message} Next step: ${nextStep}`
}

function fakeError(code, message, nextStep) {
  const error = new Error(errorText(code, message, nextStep))
  error.code = code
  error.nextStep = nextStep
  return error
}

recordCliAttempt(args)

if (args.includes("--version") || args.length === 0) {
  process.stdout.write("ba 0.7.5 (fixture)\n")
  process.exit(0)
}

if (args[0] === "daemon" && args[1] === "list") {
  const state = loadState()
  const sessions = Object.values(state.sessions).map((session) => ({
    session_id: session.name,
    pid: 4242,
    idle_seconds: 0,
    running: true,
    blender_version: "5.3.0",
    gpu: { enabled: false, backend: "NONE", cycles_device: "CPU", reason: "no GPU" },
  }))
  process.stdout.write(`${JSON.stringify({ count: sessions.length, sessions })}\n`)
  process.exit(0)
}

if (args[0] === "daemon" && args[1] === "stop") {
  const state = loadState()
  const stopped = Object.keys(state.sessions).length
  state.sessions = {}
  state.jobs = {}
  saveState(state)
  process.stdout.write(`${JSON.stringify({ stopped })}\n`)
  process.exit(0)
}

if (args.includes("session.ping")) {
  const state = loadState()
  const session = state.sessions[sessionFlag]
  if (session === undefined) {
    process.stdout.write(
      `${JSON.stringify({
        error: { code: "CONNECTION_ERROR", message: "session is not running (and --no-start was passed)", retryable: true },
        ok: false,
      })}\n`,
    )
    process.exit(1)
  }
  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      session: session.name,
      blender_version: "5.3.0",
      gpu: { enabled: false, backend: "NONE", cycles_device: "CPU", reason: "no GPU" },
    })}\n`,
  )
  process.exit(0)
}

if (!args.includes("mcp")) {
  process.stderr.write(`fake-baku: unsupported ${args.join(" ")}\n`)
  process.exit(2)
}

const isInside = (base, target) => {
  const rel = relative(base, target)
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

function resolveScoped(base, input, label = "path") {
  if (typeof input !== "string" || input.trim() === "") {
    throw fakeError("INPUT_INVALID", `${label} is required.`, `Pass a path under the synthetic workspace.`)
  }
  mkdirSync(base, { recursive: true })
  const realBase = realpathSync(base)
  const target = resolve(base, input)
  if (!isInside(resolve(base), target)) {
    throw fakeError("PATH_REFUSED", `${label} escapes its allowed root.`, "Use a path confined to the workspace root.")
  }
  let probe = target
  let suffix = ""
  while (!existsSync(probe) && dirname(probe) !== probe) {
    suffix = join(basename(probe), suffix)
    probe = dirname(probe)
  }
  if (existsSync(probe) && !isInside(realBase, resolve(realpathSync(probe), suffix))) {
    throw fakeError("PATH_REFUSED", `${label} resolves outside its allowed root.`, "Use a path confined to the workspace root.")
  }
  return target
}

function paths() {
  const root = scratchRoot()
  return {
    root,
    assets: join(root, "assets"),
    out: join(root, "out"),
    input: (value, label = "path") => resolveScoped(root, value, label),
    asset: (value, label = "path") => resolveScoped(join(root, "assets"), value, label),
    output: (value, label = "path") => resolveScoped(join(root, "out"), value, label),
  }
}

function writeScoped(base, value, content) {
  const target = resolveScoped(base, value)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, content)
  return target
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (typeof value === "object" && value !== null) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

function requestKeyOf(tool, input) {
  if (input.request_key === undefined) return undefined
  if (typeof input.request_key !== "string" || input.request_key.trim() === "") {
    throw fakeError("INPUT_INVALID", "request_key must be a non-empty string.", "Pass a stable request_key or omit it.")
  }
  const rest = { ...input }
  delete rest.request_key
  return { key: input.request_key, signature: `${tool}:${canonical(rest)}` }
}

function replayRequest(state, tool, input) {
  const request = requestKeyOf(tool, input)
  if (request === undefined) return undefined
  const saved = state.requests?.[request.key]
  if (saved === undefined) return undefined
  if (saved.signature !== request.signature) {
    throw fakeError("REQUEST_KEY_CONFLICT", "request_key was already used for a different session request.", "Use a new request_key for a different open or reset.")
  }
  return clone(saved.response)
}

function rememberRequest(state, tool, input, response) {
  const request = requestKeyOf(tool, input)
  if (request === undefined) return
  state.requests ??= {}
  state.requests[request.key] = { signature: request.signature, response: clone(response), at: Date.now() }
}

function requireSession(state, input) {
  const name = typeof input?.session === "string" && input.session !== "" ? input.session : sessionFlag
  const session = state.sessions[name]
  if (session === undefined) {
    throw fakeError("SESSION_NOT_FOUND", `no Baku session named ${JSON.stringify(name)}.`, "Call session_open or session_list first.")
  }
  return session
}

function newSession(name, options = {}) {
  return {
    name,
    width: typeof options.width === "number" ? options.width : 1920,
    height: typeof options.height === "number" ? options.height : 1080,
    fps: typeof options.fps === "number" ? options.fps : 24,
    path: options.path ?? null,
    runScripts: options.run_scripts === true,
    fileScriptsRun: 0,
    scriptsSkipped: 0,
    objects: [{ name: "Cube", type: "MESH" }, { name: "Camera", type: "CAMERA" }],
    cameraFits: 0,
    meshOps: 0,
    scriptRuns: 0,
    snapshots: {},
    bakes: [],
    saved: [],
  }
}

function listFiles(base, dir = base) {
  if (!existsSync(dir)) return []
  const found = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...listFiles(base, path))
    else if (entry.isFile()) found.push(relative(base, path).split(sep).join("/"))
  }
  return found.sort()
}

const TOOL_CASES = {
  session_list(state) {
    return { sessions: Object.values(state.sessions).map((s) => ({ session: s.name, objects: s.objects.length, width: s.width, height: s.height, fps: s.fps })) }
  },
  session_open(state, input) {
    const replay = replayRequest(state, "session_open", input)
    if (replay !== undefined) return replay
    if (input.run_scripts !== undefined && typeof input.run_scripts !== "boolean") {
      throw fakeError("INPUT_INVALID", "run_scripts must be true or false.", "Pass a boolean or omit run_scripts.")
    }
    if (input.run_scripts === true && input.path === undefined) {
      throw fakeError("INPUT_INVALID", "run_scripts requires a .blend path.", "Pass an existing .blend path or omit run_scripts.")
    }
    const name = typeof input.session === "string" && input.session !== "" ? input.session : `s${++state.nextId}`
    let file = null
    if (input.path !== undefined) {
      file = paths().input(input.path)
      if (!existsSync(file) || !statSync(file).isFile()) throw fakeError("INPUT_INVALID", "the requested .blend file does not exist.", "Pass an existing .blend under the workspace root.")
    }
    const session = newSession(name, { ...input, path: file })
    state.sessions[name] = session
    const outcome = { session: name, opened: true, path: file }
    if (file !== null) {
      session.objects.push({ name: basename(file), type: "LIBRARY" })
      if (readFileSync(file, "utf8").includes("RUN_SCRIPT")) {
        if (input.run_scripts === true) {
          session.objects.push({ name: "FileScript", type: "SCRIPT" })
          session.fileScriptsRun = 1
          outcome.scripts_run = 1
        } else {
          session.scriptsSkipped = 1
          outcome.scripts_skipped = 1
        }
      }
    }
    rememberRequest(state, "session_open", input, outcome)
    return outcome
  },
  session_reset(state, input) {
    const replay = replayRequest(state, "session_reset", input)
    if (replay !== undefined) return replay
    const name = typeof input.session === "string" && input.session !== "" ? input.session : `s${++state.nextId}`
    state.sessions[name] = newSession(name, input)
    const outcome = { session: name, reset: true, width: state.sessions[name].width, height: state.sessions[name].height, fps: state.sessions[name].fps }
    rememberRequest(state, "session_reset", input, outcome)
    return outcome
  },
  session_ping(state, input) {
    const session = requireSession(state, input)
    return { ok: true, session: session.name, blender_version: "5.3.0", gpu: { enabled: false, backend: "NONE", cycles_device: "CPU", reason: "no GPU" } }
  },
  session_info(state, input) {
    const session = requireSession(state, input)
    return { session: session.name, width: session.width, height: session.height, fps: session.fps, objects: session.objects.length, snapshots: Object.keys(session.snapshots), bakes: [...session.bakes], script_runs: session.scriptRuns }
  },
  session_save(state, input) {
    const session = requireSession(state, input)
    const target = paths().input(input.path)
    if (existsSync(target)) {
      throw fakeError("PATH_EXISTS", "the target .blend file already exists.", "Choose a new path; session_save does not overwrite existing files.")
    }
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, "BLENDER synthetic save\n")
    session.saved.push(target)
    return { session: session.name, path: target, bytes: statSync(target).size }
  },
  session_shutdown(state, input) {
    const session = requireSession(state, input)
    delete state.sessions[session.name]
    for (const [id, job] of Object.entries(state.jobs)) {
      if (job.session === session.name) {
        job.status = "cancelled"
        delete state.jobs[id]
      }
    }
    return { session: session.name, shutdown: true }
  },
  scene_inspect(state, input) {
    const session = requireSession(state, input)
    let objects = session.objects
    if (typeof input.type_filter === "string") objects = objects.filter((object) => object.type === input.type_filter)
    if (typeof input.name_prefix === "string") objects = objects.filter((object) => object.name.startsWith(input.name_prefix))
    if (typeof input.limit === "number" && input.limit >= 0) objects = objects.slice(0, input.limit)
    return { session: session.name, objects: clone(objects), count: objects.length }
  },
  scene_object_inspect(state, input) {
    const session = requireSession(state, input)
    const object = session.objects.find((entry) => entry.name === input.name)
    if (object === undefined) throw fakeError("OBJECT_NOT_FOUND", `no object named ${JSON.stringify(input.name)}.`, "Call scene_inspect to list object names.")
    return { session: session.name, object: clone(object) }
  },
  scene_overlaps(state, input) {
    const session = requireSession(state, input)
    return { session: session.name, overlaps: [], objects: Array.isArray(input.objects) ? [...input.objects] : [] }
  },
  scene_validate(state, input) {
    const session = requireSession(state, input)
    return { session: session.name, valid: true, targets: Array.isArray(input.targets) ? [...input.targets] : [], problems: [] }
  },
  camera_project(state, input) {
    const session = requireSession(state, input)
    return { session: session.name, points: [], occlusion: input.occlusion === true }
  },
  camera_fit(state, input) {
    const session = requireSession(state, input)
    session.cameraFits += 1
    return { session: session.name, applied: input.apply === true, fits: session.cameraFits }
  },
  mesh_bmesh_ops(state, input) {
    const session = requireSession(state, input)
    session.meshOps += 1
    return { session: session.name, ops: input.ops ?? "noop", mesh_ops: session.meshOps }
  },
  snapshot_save(state, input) {
    const session = requireSession(state, input)
    const id = typeof input.name === "string" && input.name !== "" ? input.name : `snapshot${Object.keys(session.snapshots).length + 1}`
    session.snapshots[id] = clone(session.objects)
    return { session: session.name, snapshot: id }
  },
  snapshot_restore(state, input) {
    const session = requireSession(state, input)
    const id = typeof input.name === "string" ? input.name : ""
    if (session.snapshots[id] === undefined) throw fakeError("INPUT_INVALID", `no snapshot named ${JSON.stringify(id)}.`, "Call snapshot_save or snapshot_diff first.")
    session.objects = clone(session.snapshots[id])
    return { session: session.name, snapshot: id, restored: true }
  },
  snapshot_diff(state, input) {
    const session = requireSession(state, input)
    return { session: session.name, added: [], removed: [], changed: [] }
  },
  script_run(state, input) {
    const session = requireSession(state, input)
    const code = typeof input.code === "string" ? input.code : ""
    if (code === "" && input.path === undefined && input.text === undefined) {
      throw fakeError("INPUT_INVALID", "script_run needs code, path or text.", "Pass inline code or an existing script path.")
    }
    if (input.path !== undefined) {
      const file = paths().input(input.path, "script path")
      if (!existsSync(file)) throw fakeError("INPUT_INVALID", "the script path does not exist.", "Pass an existing script under the workspace root.")
    }
    if (code.includes("FAIL")) {
      const partial = paths().output("script-rollback.txt")
      const existed = existsSync(partial)
      const before = clone(session)
      mkdirSync(dirname(partial), { recursive: true })
      writeFileSync(partial, "partial output\n")
      session.objects.push({ name: "RolledBack", type: "MESH" })
      if (!existed) rmSync(partial, { force: true })
      Object.assign(session, before)
      saveState(state)
      throw fakeError("SCRIPT_FAILED", "the synthetic script failed and rolled back scene and output changes.", "Fix the script, then run it again.")
    }
    if (code.includes("WRITE")) {
      const target = writeScoped(paths().out, "script-write.txt", "synthetic script output\n")
      session.scriptRuns += 1
      return { session: session.name, script_runs: session.scriptRuns, wrote: target, rolled_back: false }
    }
    if (code.includes("TEMP") && input.rollback === true) {
      session.scriptRuns += 1
      return { session: session.name, script_runs: session.scriptRuns, rolled_back: true, objects: session.objects.length }
    }
    session.scriptRuns += 1
    if (!session.objects.some((object) => object.name === "ScriptObject")) session.objects.push({ name: "ScriptObject", type: "MESH" })
    return { session: session.name, script_runs: session.scriptRuns, objects: session.objects.length, rolled_back: false }
  },
  render_frame(state, input) {
    const session = requireSession(state, input)
    if (readControl().renderFailure === true) {
      throw fakeError("RENDER_FAILED", "the synthetic renderer failed before writing output.", "Lower the render settings or choose another engine.")
    }
    const target = writeScoped(paths().out, input.path, "SYNTHETIC_PNG_FRAME\n")
    return { session: session.name, path: target, bytes: statSync(target).size }
  },
  render_contact_sheet(state, input) {
    const session = requireSession(state, input)
    if (readControl().renderFailure === true) {
      throw fakeError("RENDER_FAILED", "the synthetic contact sheet failed before writing output.", "Check the views and retry.")
    }
    const target = writeScoped(paths().out, input.path, "SYNTHETIC_CONTACT_SHEET\n")
    return { session: session.name, path: target, views: Array.isArray(input.views) ? input.views.length : 0 }
  },
  render_sequence(state, input) {
    const session = requireSession(state, input)
    const scope = paths()
    const target = resolveScoped(scope.out, input.path)
    if (readControl().renderFailure === true) {
      throw fakeError("RENDER_FAILED", "the synthetic sequence render failed before writing output.", "Choose a working renderer or retry with background.")
    }
    const id = `job${++state.nextId}`
    if (input.background === true && input.hold === true) {
      state.jobs[id] = { id, session: session.name, status: "running", path: target, frames: 0, written: false }
      return { session: session.name, job_id: id, status: "running", background: true }
    }
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, "SYNTHETIC_SEQUENCE\n")
    state.jobs[id] = { id, session: session.name, status: "complete", path: target, frames: 1, written: true }
    return { session: session.name, job_id: id, status: "complete", path: target, frames: 1 }
  },
  bake_physics(state, input) {
    const session = requireSession(state, input)
    const type = typeof input.type === "string" ? input.type : "CLOTH"
    session.bakes.push(type)
    return { session: session.name, type, bakes: [...session.bakes] }
  },
  bake_clear(state, input) {
    const session = requireSession(state, input)
    const cleared = session.bakes.length
    session.bakes = []
    return { session: session.name, cleared }
  },
  asset_library(_state, input) {
    const scope = paths()
    if (input.path !== undefined) {
      const dir = resolveScoped(scope.assets, input.path)
      if (!existsSync(dir)) throw fakeError("INPUT_INVALID", "the asset library path does not exist.", "Pass an existing directory under assets/.")
      return { assets: statSync(dir).isDirectory() ? listFiles(scope.assets, dir) : [relative(scope.assets, dir)] }
    }
    return { assets: listFiles(scope.assets) }
  },
  asset_catalog(state, input) {
    const scope = paths()
    const dir = input.path !== undefined ? resolveScoped(scope.assets, input.path) : scope.assets
    if (!existsSync(dir)) throw fakeError("INPUT_INVALID", "the asset catalog path does not exist.", "Pass an existing directory under assets/.")
    state.assetCatalog = listFiles(scope.assets, dir)
    return { assets: [...state.assetCatalog], cataloged: true }
  },
  asset_load(state, input) {
    const session = requireSession(state, input)
    const file = paths().asset(input.path)
    if (!existsSync(file) || !statSync(file).isFile()) throw fakeError("INPUT_INVALID", "the library file does not exist.", "Pass an existing file under assets/.")
    session.objects.push({ name: basename(file), type: "LIBRARY" })
    return { session: session.name, path: file, objects: session.objects.length }
  },
  asset_export(state, input) {
    const session = requireSession(state, input)
    const target = writeScoped(paths().out, input.path, "SYNTHETIC_GLTF_EXPORT\n")
    return { session: session.name, path: target, bytes: statSync(target).size }
  },
  asset_import(state, input) {
    const session = requireSession(state, input)
    const file = paths().asset(input.path)
    if (!existsSync(file) || !statSync(file).isFile()) throw fakeError("INPUT_INVALID", "the import file does not exist.", "Pass an existing file under assets/.")
    session.objects.push({ name: basename(file), type: "IMPORTED" })
    return { session: session.name, path: file, objects: session.objects.length }
  },
  image_save(state, input) {
    const session = requireSession(state, input)
    const target = writeScoped(paths().out, input.path, "SYNTHETIC_PNG_IMAGE\n")
    return { session: session.name, path: target, bytes: statSync(target).size }
  },
  schema_search() {
    return { results: [] }
  },
  schema_describe(_state, input) {
    return { name: typeof input.name === "string" ? input.name : "", schema: { type: "object" } }
  },
  ba_describe(_state, input) {
    return { command: typeof input.command === "string" ? input.command : typeof input.query === "string" ? input.query : "", description: "synthetic Baku command" }
  },
  config_get(state) {
    return { config: clone(state.config) }
  },
  config_set(state, input) {
    const values = typeof input.values === "object" && input.values !== null && !Array.isArray(input.values) ? input.values : input
    for (const [key, value] of Object.entries(values)) {
      if (key !== "session") state.config[key] = value
    }
    return { config: clone(state.config) }
  },
  job_list(state) {
    return { jobs: Object.values(state.jobs).map((job) => ({ job_id: job.id, session: job.session, status: job.status, path: job.path })) }
  },
  job_status(state, input) {
    const job = state.jobs[input.job_id]
    if (job === undefined) throw fakeError("JOB_NOT_FOUND", `no job named ${JSON.stringify(input.job_id)}.`, "Call job_list to list known jobs.")
    return { job_id: job.id, session: job.session, status: job.status, path: job.path, written: job.written }
  },
  job_wait(state, input) {
    const job = state.jobs[input.job_id]
    if (job === undefined) throw fakeError("JOB_NOT_FOUND", `no job named ${JSON.stringify(input.job_id)}.`, "Call job_list to list known jobs.")
    return { job_id: job.id, session: job.session, status: job.status, path: job.path, written: job.written }
  },
  job_cancel(state, input) {
    const job = state.jobs[input.job_id]
    if (job === undefined) throw fakeError("JOB_NOT_FOUND", `no job named ${JSON.stringify(input.job_id)}.`, "Call job_list to list known jobs.")
    if (job.status === "running") {
      job.status = "cancelled"
      job.written = false
      if (existsSync(job.path)) rmSync(job.path, { force: true })
    }
    return { job_id: job.id, status: job.status, cancelled: job.status === "cancelled" }
  },
  task(state, input) {
    const id = typeof input.id === "string" && input.id !== "" ? input.id : `task${++state.nextId}`
    state.tasks[id] = { id, title: typeof input.title === "string" ? input.title : "", status: typeof input.status === "string" ? input.status : "open" }
    return { task: clone(state.tasks[id]) }
  },
  put(state, input) {
    const key = typeof input.key === "string" && input.key !== "" ? input.key : typeof input.id === "string" ? input.id : "default"
    state.kv[key] = input.value ?? null
    return { key, stored: true }
  },
  wait(state) {
    return { tasks: Object.values(state.tasks).map((task) => ({ ...task })) }
  },
}

const state = loadState()
const extraTools = () => {
  const value = readControl().extraTools
  return Array.isArray(value) ? value.filter((name) => typeof name === "string" && name !== "") : []
}

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
let stateless = false
let buffer = ""

function handle(msg) {
  if (msg.method === "server/discover") {
    stateless = true
    return send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        supportedVersions: ["2026-07-28", "2025-11-25"],
        capabilities: { tools: {} },
        _meta: { "io.modelcontextprotocol/serverInfo": { name: "baku", version: "0.7.5" } },
        instructions: "Synthetic Baku stateless MCP server for tests.",
        resultType: "complete",
        ttlMs: 0,
        cacheScope: "private",
      },
    })
  }
  if (msg.method === "initialize") {
    return send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params?.protocolVersion ?? "2025-11-25",
        capabilities: { tools: {} },
        serverInfo: { name: "baku", version: "0.7.5" },
        instructions: "Synthetic Baku MCP server for tests.",
      },
    })
  }
  if (msg.method === "notifications/initialized" || msg.method === "notifications/cancelled") return
  if (msg.method === "tools/list") {
    const tools = liveTools.map((entry) => ({
      name: entry.name,
      description: `Synthetic ${entry.name} tool for Baku tests.`,
      inputSchema: { type: "object", properties: {}, additionalProperties: true },
      annotations: { readOnlyHint: syntheticReadOnly.has(entry.name), openWorldHint: false },
    }))
    for (const name of extraTools()) {
      tools.push({
        name,
        description: "Synthetic unclassified tool for report drift tests.",
        inputSchema: { type: "object", properties: {}, additionalProperties: true },
        annotations: { readOnlyHint: false, openWorldHint: false },
      })
    }
    return send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { tools, ...(stateless ? { resultType: "complete", ttlMs: 0, cacheScope: "private" } : {}) },
    })
  }
  if (msg.method === "tools/call") {
    recordRawCall(msg)
    const name = msg.params?.name ?? ""
    const input = msg.params?.arguments ?? {}
    const known = TOOL_CASES[name]
    if (known === undefined || liveTools.every((entry) => entry.name !== name) && !extraTools().includes(name)) {
      return send({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: errorText("UNKNOWN_TOOL", `Baku has no tool named ${JSON.stringify(name)}.`, "Call tools/list and use a declared tool name.") } })
    }
    const control = readControl()
    state.dispatches ??= {}
    state.dispatches[name] = (state.dispatches[name] ?? 0) + 1
    try {
      const result = known(state, input)
      saveState(state)
      if (Array.isArray(control.uncertainTools) && control.uncertainTools.includes(name)) {
        return send({
          jsonrpc: "2.0",
          id: msg.id,
          error: {
            code: -32001,
            message: errorText("UNCERTAIN", `${name} applied its effect but the synthetic response was lost.`, "Reconcile provider state before starting a new attempt."),
          },
        })
      }
      return send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
          ...(stateless ? { resultType: "complete" } : {}),
        },
      })
    } catch (error) {
      saveState(state)
      const message = error instanceof Error ? error.message : String(error)
      return send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          content: [{ type: "text", text: message }],
          isError: true,
          ...(stateless ? { resultType: "complete" } : {}),
        },
      })
    }
  }
  if (msg.method === "ping") {
    return send({ jsonrpc: "2.0", id: msg.id, result: stateless ? { resultType: "complete" } : {} })
  }
  if (msg.id !== undefined) return send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } })
}

process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => {
  buffer += chunk
  let index = buffer.indexOf("\n")
  while (index !== -1) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (line !== "") {
      try {
        handle(JSON.parse(line))
      } catch {
        // Ignore malformed test input.
      }
    }
    index = buffer.indexOf("\n")
  }
})
process.stdin.on("end", () => process.exit(0))
