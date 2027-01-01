/**
 * Independent immutable expectations for the Baku synthetic fixture and registration proofs.
 *
 * This file deliberately imports nothing from the fixture or the manifest: it is the reference table the tests compare
 * the actual factory fields, packed registration, arguments, exact results, complete state transitions and effect
 * targets against. It covers all 41 raw MCP tools plus the `status` and `report` plugin methods.
 */
type JsonObject = Record<string, unknown>

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== "object" || value === null) return value
  if (seen.has(value)) return value
  seen.add(value)
  for (const child of Object.values(value)) deepFreeze(child, seen)
  return Object.freeze(value)
}

export const EXPECTED_PLUGIN = "baku"
export const EXPECTED_VERSION = "0.0.12"

export interface ExpectedMethod {
  readonly class: "read" | "write" | "export" | "delete" | "admin"
  readonly accounts: "none"
  readonly effect?: "ask"
}

export const EXPECTED_METHODS: Readonly<Record<string, ExpectedMethod>> = deepFreeze({
  status: { class: "read", accounts: "none" },
  report: { class: "read", accounts: "none" },
  "mcp:ba_describe": { class: "read", accounts: "none" },
  "mcp:session_list": { class: "read", accounts: "none" },
  "mcp:session_ping": { class: "read", accounts: "none" },
  "mcp:session_info": { class: "read", accounts: "none" },
  "mcp:session_open": { class: "write", accounts: "none", effect: "ask" },
  "mcp:session_reset": { class: "write", accounts: "none" },
  "mcp:session_save": { class: "write", accounts: "none", effect: "ask" },
  "mcp:session_shutdown": { class: "delete", accounts: "none", effect: "ask" },
  "mcp:scene_inspect": { class: "read", accounts: "none" },
  "mcp:scene_object_inspect": { class: "read", accounts: "none" },
  "mcp:scene_overlaps": { class: "read", accounts: "none" },
  "mcp:scene_validate": { class: "read", accounts: "none" },
  "mcp:camera_project": { class: "read", accounts: "none" },
  "mcp:camera_fit": { class: "write", accounts: "none" },
  "mcp:mesh_bmesh_ops": { class: "write", accounts: "none" },
  "mcp:snapshot_save": { class: "write", accounts: "none" },
  "mcp:snapshot_restore": { class: "write", accounts: "none" },
  "mcp:snapshot_diff": { class: "read", accounts: "none" },
  "mcp:script_run": { class: "admin", accounts: "none", effect: "ask" },
  "mcp:render_frame": { class: "export", accounts: "none", effect: "ask" },
  "mcp:render_contact_sheet": { class: "export", accounts: "none", effect: "ask" },
  "mcp:render_sequence": { class: "export", accounts: "none", effect: "ask" },
  "mcp:bake_physics": { class: "write", accounts: "none" },
  "mcp:bake_clear": { class: "delete", accounts: "none", effect: "ask" },
  "mcp:asset_library": { class: "read", accounts: "none" },
  "mcp:asset_load": { class: "write", accounts: "none", effect: "ask" },
  "mcp:asset_catalog": { class: "write", accounts: "none", effect: "ask" },
  "mcp:asset_export": { class: "export", accounts: "none", effect: "ask" },
  "mcp:asset_import": { class: "write", accounts: "none", effect: "ask" },
  "mcp:image_save": { class: "export", accounts: "none", effect: "ask" },
  "mcp:schema_search": { class: "read", accounts: "none" },
  "mcp:schema_describe": { class: "read", accounts: "none" },
  "mcp:config_get": { class: "read", accounts: "none" },
  "mcp:config_set": { class: "write", accounts: "none", effect: "ask" },
  "mcp:job_list": { class: "read", accounts: "none" },
  "mcp:job_status": { class: "read", accounts: "none" },
  "mcp:job_wait": { class: "read", accounts: "none" },
  "mcp:job_cancel": { class: "write", accounts: "none", effect: "ask" },
  "mcp:task": { class: "write", accounts: "none", effect: "ask" },
  "mcp:put": { class: "write", accounts: "none", effect: "ask" },
  "mcp:wait": { class: "read", accounts: "none" },
})

export const EXPECTED_MCP_ARGUMENTS: Readonly<Record<string, Readonly<JsonObject>>> = deepFreeze({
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

export const EXPECTED_INPUTS: Readonly<Record<string, Readonly<JsonObject>>> = deepFreeze({
  status: {},
  report: {},
  ...Object.fromEntries(Object.entries(EXPECTED_MCP_ARGUMENTS).map(([name, args]) => [`mcp:${name}`, args])),
})

export const EXPECTED_MCP_TOOLS: readonly { readonly name: string; readonly mutating: boolean; readonly arguments: Readonly<JsonObject> }[] = deepFreeze(
  Object.entries(EXPECTED_METHODS)
    .filter(([method]) => method.startsWith("mcp:"))
    .map(([method, item]) => {
      const name = method.slice("mcp:".length)
      return { name, mutating: item.class !== "read", arguments: EXPECTED_MCP_ARGUMENTS[name] ?? {} }
    }),
)

export const EXPECTED_STATE: Readonly<JsonObject> = deepFreeze({
  sessions: {
    main: {
      path: null,
      objects: ["Cube", "Camera", "Scratch"],
      snapshots: { base: ["Cube", "Camera"] },
      bakes: ["RIGIDBODY"],
      cameraFits: 0,
      meshOps: 0,
      scripts: 0,
    },
    other: {
      path: "assets/scene.blend",
      objects: ["Other"],
      snapshots: {},
      bakes: ["CLOTH"],
      cameraFits: 2,
      meshOps: 1,
      scripts: 1,
    },
  },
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
})

const mainBefore = {
  path: null,
  objects: ["Cube", "Camera", "Scratch"],
  snapshots: { base: ["Cube", "Camera"] },
  bakes: ["RIGIDBODY"],
  cameraFits: 0,
  meshOps: 0,
  scripts: 0,
}

const otherBefore = {
  path: "assets/scene.blend",
  objects: ["Other"],
  snapshots: {},
  bakes: ["CLOTH"],
  cameraFits: 2,
  meshOps: 1,
  scripts: 1,
}

export interface ExpectedTransition {
  readonly path: readonly string[]
  readonly before?: unknown
  readonly after?: unknown
}

const shutdownBefore = structuredClone(EXPECTED_STATE) as unknown as JsonObject
const shutdownAfter = structuredClone(EXPECTED_STATE) as unknown as JsonObject
delete (shutdownAfter.sessions as JsonObject).other
delete (shutdownAfter.jobs as JsonObject).job1

export const EXPECTED_EFFECTS: Readonly<
  Record<string, { readonly operation: string; readonly account: string; readonly target: string; readonly state: ExpectedTransition }>
> = deepFreeze({
  "mcp:session_open": {
    operation: "baku.session_open",
    account: "default",
    target: "main",
    state: {
      path: ["sessions", "main"],
      before: mainBefore,
      after: { path: "assets/scene.blend", objects: ["Cube", "Camera", "scene.blend"], snapshots: {}, bakes: [], cameraFits: 0, meshOps: 0, scripts: 0 },
    },
  },
  "mcp:session_reset": {
    operation: "baku.session_reset",
    account: "default",
    target: "other",
    state: { path: ["sessions", "other"], before: otherBefore, after: { path: null, objects: ["Cube", "Camera"], snapshots: {}, bakes: [], cameraFits: 0, meshOps: 0, scripts: 0 } },
  },
  "mcp:session_save": {
    operation: "baku.session_save",
    account: "default",
    target: "saves/main.blend",
    state: { path: ["workspace", "files", "saves/main.blend"], after: "BLENDER synthetic save\n" },
  },
  "mcp:camera_fit": {
    operation: "baku.camera_fit",
    account: "default",
    target: "main",
    state: { path: ["sessions", "main", "cameraFits"], before: 0, after: 1 },
  },
  "mcp:mesh_bmesh_ops": {
    operation: "baku.mesh_bmesh_ops",
    account: "default",
    target: "main",
    state: { path: ["sessions", "main", "meshOps"], before: 0, after: 1 },
  },
  "mcp:snapshot_save": {
    operation: "baku.snapshot_save",
    account: "default",
    target: "base",
    state: { path: ["sessions", "main", "snapshots", "base"], before: ["Cube", "Camera"], after: ["Cube", "Camera", "Scratch"] },
  },
  "mcp:snapshot_restore": {
    operation: "baku.snapshot_restore",
    account: "default",
    target: "main",
    state: { path: ["sessions", "main", "objects"], before: ["Cube", "Camera", "Scratch"], after: ["Cube", "Camera"] },
  },
  "mcp:bake_physics": {
    operation: "baku.bake_physics",
    account: "default",
    target: "main",
    state: { path: ["sessions", "main", "bakes"], before: ["RIGIDBODY"], after: ["RIGIDBODY", "CLOTH"] },
  },
  "mcp:asset_load": {
    operation: "baku.asset_load",
    account: "default",
    target: "main",
    state: { path: ["sessions", "main", "objects"], before: ["Cube", "Camera", "Scratch"], after: ["Cube", "Camera", "Scratch", "model.blend"] },
  },
  "mcp:asset_catalog": {
    operation: "baku.asset_catalog",
    account: "default",
    target: ".",
    state: { path: ["assetCatalog", "."], after: { assets: ["asset.glb", "model.blend", "scene.blend"], cataloged: true } },
  },
  "mcp:asset_import": {
    operation: "baku.asset_import",
    account: "default",
    target: "main",
    state: { path: ["sessions", "main", "objects"], before: ["Cube", "Camera", "Scratch"], after: ["Cube", "Camera", "Scratch", "asset.glb"] },
  },
  "mcp:config_set": {
    operation: "baku.config_set",
    account: "default",
    target: "config",
    state: { path: ["config"], before: {}, after: { samples: 8 } },
  },
  "mcp:job_cancel": {
    operation: "baku.job_cancel",
    account: "default",
    target: "job1",
    state: { path: ["jobs", "job1", "status"], before: "running", after: "cancelled" },
  },
  "mcp:task": {
    operation: "baku.task",
    account: "default",
    target: "task-a",
    state: { path: ["tasks", "task-a"], after: { id: "task-a", title: "Review", status: "open" } },
  },
  "mcp:put": {
    operation: "baku.put",
    account: "default",
    target: "note",
    state: { path: ["kv", "note"], after: { a: 1 } },
  },
  "mcp:script_run": {
    operation: "baku.script_run",
    account: "default",
    target: "main",
    state: {
      path: ["sessions", "main"],
      before: mainBefore,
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
    account: "default",
    target: "out/frame.png",
    state: { path: ["outputs", "out/frame.png"], after: { session: "main", kind: "frame" } },
  },
  "mcp:render_contact_sheet": {
    operation: "baku.render_contact_sheet",
    account: "default",
    target: "out/sheet.png",
    state: { path: ["outputs", "out/sheet.png"], after: { session: "main", kind: "contact_sheet", views: 1 } },
  },
  "mcp:render_sequence": {
    operation: "baku.render_sequence",
    account: "default",
    target: "out/sequence.mp4",
    state: { path: ["outputs", "out/sequence.mp4"], after: { session: "main", kind: "sequence", frames: 1 } },
  },
  "mcp:asset_export": {
    operation: "baku.asset_export",
    account: "default",
    target: "out/model.glb",
    state: { path: ["outputs", "out/model.glb"], after: { session: "main", kind: "asset_export" } },
  },
  "mcp:image_save": {
    operation: "baku.image_save",
    account: "default",
    target: "out/image.png",
    state: { path: ["outputs", "out/image.png"], after: { session: "main", kind: "image_save" } },
  },
  "mcp:bake_clear": {
    operation: "baku.bake_clear",
    account: "default",
    target: "main",
    state: { path: ["sessions", "main", "bakes"], before: ["RIGIDBODY"], after: [] },
  },
  "mcp:session_shutdown": {
    operation: "baku.session_shutdown",
    account: "default",
    target: "other",
    state: { path: [], before: shutdownBefore, after: shutdownAfter },
  },
})

export const EXPECTED_RESULTS: Readonly<Record<string, JsonObject>> = deepFreeze({
  ba_describe: { command: "render.frame", description: "synthetic Baku command" },
  session_list: { sessions: [{ session: "main", objects: 3 }, { session: "other", objects: 1 }] },
  session_ping: { ok: true, session: "main", blender_version: "5.3.0", gpu: { enabled: false, backend: "NONE", cycles_device: "CPU" } },
  session_info: { session: "main", objects: 3, snapshots: ["base"], bakes: ["RIGIDBODY"], script_runs: 0 },
  session_open: { session: "main", opened: true, path: "assets/scene.blend" },
  session_reset: { session: "other", reset: true },
  session_save: { session: "main", path: "saves/main.blend", bytes: 23 },
  session_shutdown: { session: "other", shutdown: true },
  scene_inspect: { session: "main", objects: ["Cube", "Camera", "Scratch"], count: 3 },
  scene_object_inspect: { session: "main", object: { name: "Cube" } },
  scene_overlaps: { session: "main", overlaps: [], objects: ["Cube"] },
  scene_validate: { session: "main", valid: true, targets: [], problems: [] },
  camera_project: { session: "main", points: [], occlusion: false },
  camera_fit: { session: "main", applied: true, fits: 1 },
  mesh_bmesh_ops: { session: "main", ops: "subdivide", mesh_ops: 1 },
  snapshot_save: { session: "main", snapshot: "base" },
  snapshot_restore: { session: "main", snapshot: "base", restored: true },
  snapshot_diff: { session: "main", added: [], removed: [], changed: [] },
  script_run: { session: "main", script_runs: 1, objects: 4, rolled_back: false },
  render_frame: { session: "main", path: "out/frame.png", kind: "frame" },
  render_contact_sheet: { session: "main", path: "out/sheet.png", kind: "contact_sheet", views: 1 },
  render_sequence: { session: "main", path: "out/sequence.mp4", kind: "sequence", frames: 1 },
  bake_physics: { session: "main", type: "CLOTH", bakes: ["RIGIDBODY", "CLOTH"] },
  bake_clear: { session: "main", cleared: 1 },
  asset_library: { assets: ["asset.glb", "model.blend", "scene.blend"] },
  asset_load: { session: "main", path: "assets/model.blend", objects: 4 },
  asset_catalog: { assets: ["asset.glb", "model.blend", "scene.blend"], cataloged: true },
  asset_export: { session: "main", path: "out/model.glb", kind: "asset_export" },
  asset_import: { session: "main", path: "assets/asset.glb", objects: 4 },
  image_save: { session: "main", path: "out/image.png", kind: "image_save" },
  schema_search: { results: [], query: "render" },
  schema_describe: { name: "Image", schema: { type: "object" } },
  config_get: { config: {} },
  config_set: { config: { samples: 8 } },
  job_list: { jobs: [{ job_id: "job1", session: "other", status: "running" }] },
  job_status: { job_id: "job1", session: "other", status: "running" },
  job_wait: { job_id: "job1", session: "other", status: "running" },
  job_cancel: { job_id: "job1", status: "cancelled", cancelled: true },
  task: { task: { id: "task-a", title: "Review", status: "open" } },
  put: { key: "note", stored: true },
  wait: { tasks: [] },
})
