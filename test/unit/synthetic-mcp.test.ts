import { afterAll, beforeAll, describe, expect, test } from "vitest"
import { execFileSync, spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process"
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { inflateSync } from "node:zlib"
import { readLiveStatus, resolveBinary } from "../../src/provider/binary.js"
import { serverCommand } from "../../src/provider/server.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const wrapper = join(repo, "bin", "mcp.mjs")
const fake = join(repo, "test", "fixtures", "fake-baku.mjs")
const liveTools = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as {
  tools: { name: string; readOnly: boolean }[]
}
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as {
  version: string
  capabilities: { methods: Record<string, { class: string }> }
}
const syntheticCases = JSON.parse(readFileSync(join(repo, "test", "fixtures", "synthetic-cases.json"), "utf8")) as {
  tools: Record<string, { expectedClass: string; expectedEffect: string; positive: Record<string, unknown> }>
  negative: { caseId: string; tool: string; args: Record<string, unknown>; code: string; rpcError?: boolean }[]
}

interface RpcError {
  readonly code: number
  readonly message: string
}

interface ToolAnswer {
  readonly result?: { readonly content?: { readonly text?: string }[]; readonly structuredContent?: Record<string, unknown>; readonly isError?: boolean }
  readonly error?: RpcError
}

class McpClient {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly stateless: boolean
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (reason: RpcError) => void }>()
  private nextId = 1
  private buffer = ""
  private stderr = ""

  private constructor(child: ChildProcessWithoutNullStreams, stateless = false) {
    this.child = child
    this.stateless = stateless
    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    child.stderr.on("data", (chunk: string) => {
      this.stderr += chunk
    })
    child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk
      let index = this.buffer.indexOf("\n")
      while (index !== -1) {
        const line = this.buffer.slice(0, index).trim()
        this.buffer = this.buffer.slice(index + 1)
        if (line !== "") {
          const message = JSON.parse(line) as { id?: number; result?: unknown; error?: RpcError }
          if (typeof message.id === "number") {
            const waiting = this.pending.get(message.id)
            this.pending.delete(message.id)
            if (waiting !== undefined) {
              if (message.error !== undefined) waiting.reject(message.error)
              else waiting.resolve(message.result)
            }
          }
        }
        index = this.buffer.indexOf("\n")
      }
    })
    child.on("exit", (code) => {
      for (const waiting of this.pending.values()) waiting.reject({ code: -32000, message: `MCP server exited with ${code}: ${this.stderr.slice(0, 200)}` })
      this.pending.clear()
    })
  }

  static async start(options: {
    readonly base: string
    readonly root: string
    readonly session?: string
    readonly pinned?: string[]
    readonly real?: boolean
    readonly legacy?: boolean
    readonly wrapper?: string
  }): Promise<McpClient> {
    const stateDir = join(options.base, "state")
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(join(stateDir, "control.json"), JSON.stringify({ root: options.root }))
    const env = {
      ...(options.real
        ? { PATH: process.env.PATH, HOME: options.base, BAKU_GPU: "0", BAKU_RUNTIME_DIR: stateDir, XDG_CONFIG_HOME: join(options.base, "config"), XDG_CACHE_HOME: join(options.base, "cache") }
        : { ...process.env, BAKU_FAKE_STATE_DIR: stateDir, BAKU_FAKE_ROOT: options.root }),
      XDG_DATA_HOME: join(options.base, "xdg-data"),
    }
    const serverArgs = options.pinned ?? [fake, "mcp", "--session", options.session ?? "main"]
    const entry = options.wrapper ?? wrapper
    const child = spawn(process.execPath, [entry, ...serverArgs], { cwd: options.real ? options.root : options.base, env, stdio: ["pipe", "pipe", "pipe"] })
    const client = new McpClient(child, options.real === true && options.legacy !== true)
    try {
      if (options.real && options.legacy) {
        await client.request("initialize", {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "baku-native-test", version: "0.0.0" },
        })
        client.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`)
      } else {
        await client.request("ping", {})
      }
      return client
    } catch (error) {
      await client.close().catch(() => undefined)
      throw error
    }
  }

  request(method: string, params?: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId++
    if (this.stateless) {
      params = { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } }
    }
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) })}\n`)
    })
  }

  async toolsList(): Promise<{ name: string; readOnlyHint?: boolean }[]> {
    const result = (await this.request("tools/list", {})) as { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] }
    return result.tools.map((tool) => ({ name: tool.name, ...(tool.annotations?.readOnlyHint === undefined ? {} : { readOnlyHint: tool.annotations.readOnlyHint }) }))
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> {
    try {
      return { result: (await this.request("tools/call", { name, arguments: args })) as ToolAnswer["result"] }
    } catch (error) {
      return { error: error as RpcError }
    }
  }

  async ok(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const answer = await this.call(name, args)
    if (answer.error !== undefined) throw new Error(`${name} returned RPC error: ${answer.error.message}`, { cause: answer.error })
    expect(answer.result?.isError, `${name} returned an error: ${answer.result?.content?.[0]?.text ?? ""}`).not.toBe(true)
    return answer.result?.structuredContent ?? {}
  }

  async failed(name: string, args: Record<string, unknown> = {}, code: string): Promise<string> {
    const answer = await this.call(name, args)
    if (answer.error !== undefined) {
      expect(answer.error.message, `${name} RPC error code`).toContain(code)
      return answer.error.message
    }
    expect(answer.result?.isError, `${name} should refuse with ${code}`).toBe(true)
    const text = answer.result?.content?.[0]?.text ?? ""
    expect(text, `${name} refusal code`).toContain(code)
    return text
  }

  async close(): Promise<void> {
    if (this.child.exitCode !== null) return
    this.child.stdin.end()
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.child.kill("SIGKILL")
        resolve()
      }, 2_000)
      this.child.once("exit", () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
}

const temporary = mkdtempSync(join(tmpdir(), "baku-synthetic-"))
let counter = 0

function world(): { base: string; root: string; stateDir: string; outside: string } {
  const base = join(temporary, `case-${++counter}`)
  const root = join(base, "workspace")
  const stateDir = join(base, "state")
  const outside = join(base, "outside")
  for (const dir of [root, join(root, "assets"), join(root, "out"), stateDir, outside]) mkdirSync(dir, { recursive: true })
  return { base, root, stateDir, outside }
}

function readState(stateDir: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(join(stateDir, "state.json"), "utf8")) as Record<string, unknown>
  } catch {
    return {}
  }
}

function readEffectiveState(stateDir: string): Record<string, unknown> {
  const state = readState(stateDir)
  delete state.dispatches
  return state
}

function filesUnder(base: string): Record<string, string> {
  const found: Record<string, string> = {}
  if (!existsSync(base)) return found
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) found[relative(base, path).split(sep).join("/")] = readFileSync(path, "utf8")
    }
  }
  walk(base)
  return found
}

const RUNTIME_INVENTORY_PREFIXES = ["state/", "config/", "cache/", "xdg-data/"] as const

function inventoryDelta(before: readonly string[], after: readonly string[]): { created: string[]; removed: string[] } {
  const prior = new Set(before)
  const current = new Set(after)
  return {
    created: after.filter((path) => !prior.has(path)).sort(),
    removed: before.filter((path) => !current.has(path)).sort(),
  }
}

function unexpectedInventory(created: readonly string[], expectedOutput: string): string[] {
  return created
    .filter((path) => path !== expectedOutput && !RUNTIME_INVENTORY_PREFIXES.some((prefix) => path.startsWith(prefix)))
    .sort()
}

beforeAll(() => {
  chmodSync(wrapper, 0o755)
  chmodSync(fake, 0o755)
})

afterAll(() => rmSync(temporary, { recursive: true, force: true }))

function pinnedArgs(info: Awaited<ReturnType<typeof resolveBinary>>, session: string): string[] {
  const [entry, ...pinned] = serverCommand(info, { session, noOutputSchema: false })
  expect(entry).toBe(wrapper)
  expect(pinned.slice(-3)).toEqual(["mcp", "--session", session])
  return pinned
}

async function pinnedClient() {
  const { base, root } = world()
  const session = `qa-${process.pid}-${counter}`
  const info = await resolveBinary({ optionPath: process.env.BAKU_TEST_BIN!, verify: true, packageRoot: repo, cacheRoot: base })
  expect(info.verified).toBe(true)
  const pinned = pinnedArgs(info, session)
  const client = await McpClient.start({
    base,
    root,
    real: true,
    pinned,
  })
  return { client, root, base, session, info }
}

function unpackPackage(base: string): string {
  const output = execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", base], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, npm_config_cache: join(base, "npm-cache"), npm_config_audit: "false", npm_config_fund: "false" },
  })
  const tarball = join(base, output.trim().split("\n").at(-1)!)
  const unpacked = join(base, "unpacked")
  mkdirSync(unpacked, { recursive: true })
  execFileSync("tar", ["-xzf", tarball, "-C", unpacked])
  const entry = join(unpacked, "package", "bin", "mcp.mjs")
  chmodSync(entry, 0o755)
  expect(existsSync(entry)).toBe(true)
  return entry
}

function rendererEnvironment(base: string, stateDir: string): Record<string, string | undefined> {
  return {
    ...process.env,
    HOME: base,
    XDG_CONFIG_HOME: join(base, "config"),
    XDG_CACHE_HOME: join(base, "cache"),
    XDG_DATA_HOME: join(base, "xdg-data"),
    BAKU_RUNTIME_DIR: stateDir,
    BAKU_GPU: "0",
  }
}

function rendererSessionIds(info: Awaited<ReturnType<typeof resolveBinary>>, stateDir: string): string[] {
  const base = dirname(stateDir)
  const result = spawnSync(info.path, ["daemon", "list"], {
    env: rendererEnvironment(base, stateDir),
    encoding: "utf8",
    timeout: 10_000,
  })
  expect(result.status, result.stderr).toBe(0)
  const parsed = JSON.parse(result.stdout) as { sessions?: unknown }
  expect(Array.isArray(parsed.sessions), `malformed ba daemon list output: ${result.stdout}`).toBe(true)
  return (parsed.sessions as unknown[]).map((entry) => {
    const session = typeof entry === "object" && entry !== null ? (entry as { session_id?: unknown }).session_id : undefined
    expect(typeof session, `malformed ba daemon list session entry: ${JSON.stringify(entry)}`).toBe("string")
    return String(session)
  })
}

async function cleanupDedicatedRuntime(info: Awaited<ReturnType<typeof resolveBinary>>, stateDir: string): Promise<void> {
  const base = dirname(stateDir)
  for (const session of rendererSessionIds(info, stateDir)) {
    const result = spawnSync(info.path, ["daemon", "stop", "--session", session], {
      env: rendererEnvironment(base, stateDir),
      encoding: "utf8",
      timeout: 20_000,
    })
    if (result.error !== undefined) throw new Error(`could not stop session ${session}: ${result.error.message}`)
    expect(result.status, `could not stop session ${session}: ${result.stderr || result.stdout}`).toBe(0)
  }
  expect(await waitForRendererSessions(info, stateDir, []), "renderer daemons before sandbox cleanup").toEqual([])
}

function writeInitializationFaultWrapper(base: string, pidFile: string): string {
  const path = join(base, "fault-init-wrapper.mjs")
  writeFileSync(
    path,
    String.raw`
import { writeFileSync } from "node:fs"
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
let buffer = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => {
  buffer += chunk
  let index = buffer.indexOf("\n")
  while (index !== -1) {
    const line = buffer.slice(0, index).trim()
    buffer = buffer.slice(index + 1)
    if (line !== "") {
      const request = JSON.parse(line)
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32002, message: "injected initialization failure" } }) + "\n")
    }
    index = buffer.indexOf("\n")
  }
})
process.stdin.on("end", () => process.exit(0))
setInterval(() => {}, 1000)
`,
  )
  return path
}

function writeLostReplyWrapper(base: string, packagedWrapper: string, targetSession: string): string {
  const path = join(base, "fault-reply-wrapper.mjs")
  writeFileSync(
    path,
    String.raw`
import { spawn } from "node:child_process"
const args = process.argv.slice(2)
const child = spawn(process.execPath, [${JSON.stringify(packagedWrapper)}, ...args], { stdio: ["pipe", "pipe", "pipe"] })
child.stderr.pipe(process.stderr)
const pending = new Set()
let inputBuffer = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => {
  inputBuffer += chunk
  let index = inputBuffer.indexOf("\n")
  while (index !== -1) {
    const line = inputBuffer.slice(0, index).trim()
    inputBuffer = inputBuffer.slice(index + 1)
    if (line !== "") {
      const request = JSON.parse(line)
      if (request.method === "tools/call" && request.params?.name === "session_reset" && request.params?.arguments?.session === ${JSON.stringify(targetSession)}) pending.add(request.id)
      child.stdin.write(line + "\n")
    }
    index = inputBuffer.indexOf("\n")
  }
})
process.stdin.on("end", () => child.stdin.end())
let outputBuffer = ""
child.stdout.setEncoding("utf8")
child.stdout.on("data", (chunk) => {
  outputBuffer += chunk
  let index = outputBuffer.indexOf("\n")
  while (index !== -1) {
    const line = outputBuffer.slice(0, index).trim()
    outputBuffer = outputBuffer.slice(index + 1)
    if (line !== "") {
      const message = JSON.parse(line)
      if (message.id !== undefined && pending.has(message.id)) {
        pending.delete(message.id)
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32001, message: "injected lost session_reset reply" } }) + "\n")
      } else {
        process.stdout.write(line + "\n")
      }
    }
    index = outputBuffer.indexOf("\n")
  }
})
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
child.on("error", (error) => {
  process.stderr.write(error.message + "\n")
  process.exit(1)
})
`,
  )
  return path
}

async function waitForProcessExit(pid: number): Promise<boolean> {
  const deadline = Date.now() + 2_000
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return false
}

async function waitForRendererSessions(
  info: Awaited<ReturnType<typeof resolveBinary>>,
  stateDir: string,
  expected: readonly string[],
): Promise<string[]> {
  const want = [...expected].sort()
  const deadline = Date.now() + 5_000
  let seen: string[] = []
  while (Date.now() < deadline) {
    seen = rendererSessionIds(info, stateDir).sort()
    if (JSON.stringify(seen) === JSON.stringify(want)) return seen
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  expect(seen).toEqual(want)
  return seen
}

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function decodePng(input: Buffer): { format: "PNG"; width: number; height: number; bitDepth: number; colorType: number; bytes: number } {
  expect(input.subarray(0, 8).toString("hex"), "PNG signature").toBe("89504e470d0a1a0a")
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const types: string[] = []
  const idat: Buffer[] = []
  while (offset + 12 <= input.length) {
    const length = input.readUInt32BE(offset)
    const type = input.subarray(offset + 4, offset + 8).toString("ascii")
    const start = offset + 8
    const end = start + length
    expect(end + 4, `truncated ${type} chunk`).toBeLessThanOrEqual(input.length)
    const data = input.subarray(start, end)
    expect(crc32(input.subarray(offset + 4, end)), `${type} CRC`).toBe(input.readUInt32BE(end))
    types.push(type)
    if (type === "IHDR") {
      expect(length).toBe(13)
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]!
      colorType = data[9]!
      expect(data[10]).toBe(0)
      expect(data[11]).toBe(0)
      expect(data[12]).toBe(0)
    } else if (type === "IDAT") {
      idat.push(data)
    }
    offset = end + 4
    if (type === "IEND") break
  }
  expect(types[0]).toBe("IHDR")
  expect(types.at(-1)).toBe("IEND")
  expect(idat.length).toBeGreaterThan(0)
  const channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[colorType]
  expect(channels, `PNG colour type ${colorType}`).toBeDefined()
  const rowBytes = Math.ceil((width * channels! * bitDepth) / 8)
  const raw = inflateSync(Buffer.concat(idat))
  expect(raw.length).toBe(height * (1 + rowBytes))
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (1 + rowBytes)]!
    expect(filter, `PNG row ${row} filter`).toBeGreaterThanOrEqual(0)
    expect(filter, `PNG row ${row} filter`).toBeLessThanOrEqual(4)
  }
  return { format: "PNG", width, height, bitDepth, colorType, bytes: input.length }
}

async function shutdownModernSessions(
  info: Awaited<ReturnType<typeof resolveBinary>>,
  stateDir: string,
  client: McpClient,
  sessions: readonly string[],
): Promise<void> {
  const failures: string[] = []
  for (const session of sessions) {
    try {
      await client.ok("session_shutdown", { session })
    } catch (error) {
      failures.push(`${session}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  expect(failures, "session shutdown failures").toEqual([])
  expect(await waitForRendererSessions(info, stateDir, []), "renderer daemons after session shutdown").toEqual([])
}

async function shutdownLegacySession(
  info: Awaited<ReturnType<typeof resolveBinary>>,
  stateDir: string,
  client: McpClient,
  session: string,
  created: boolean,
): Promise<void> {
  if (created) {
    const shutdown = await client.ok("session_shutdown", {})
    expect(shutdown.session_id ?? shutdown.session).toBe(session)
  }
  expect(await waitForRendererSessions(info, stateDir, []), "renderer daemons after legacy shutdown").toEqual([])
}

test.runIf(process.env.BAKU_TEST_BIN)("pinned Baku advertises the classified tools and renders on the CPU through the verifying wrapper", async () => {
  const { client, root, base, session } = await pinnedClient()
  try {
    const listed = await client.toolsList()
    // OpenCode reserves baku_status for plugin health. The CLI tool with that name reads the task board.
    expect(listed.filter((entry) => entry.name === "status")).toEqual([{ name: "status", readOnlyHint: true }])
    const exposed = listed.filter((entry) => entry.name !== "status")
    expect(exposed.map((entry) => `mcp:${entry.name}`).sort()).toEqual(Object.keys(pkg.capabilities.methods).filter((key) => key.startsWith("mcp:")).sort())
    await client.ok("session_reset", { session, width: 96, height: 96 })
    try {
      await client.ok("script_run", {
        session,
        code: `
          bpy.ops.mesh.primitive_cube_add({size:2})
          bpy.ops.object.light_add({type:"POINT",location:[2,-3,4]})
          C.object.data.energy=750
          bpy.ops.object.camera_add({location:[4,-5,3]})
          C.object.rotation_euler=Vector([0,0,0]).sub(C.object.location).to_track_quat("-Z","Y").to_euler()
          C.scene.camera=C.object
          C.scene.render.engine="CYCLES"
          C.scene.cycles.device="CPU"
        `,
      })
      const options = { session, width: 96, height: 96, engine: "CYCLES", device: "CPU", samples: 2, attach: "none" }
      const path = join(root, "frame.png")
      const frame = await client.ok("render_frame", { ...options, path })
      expect(frame).toMatchObject({ path, device: "CPU", engine: "CYCLES", width: 96, height: 96, stats: { is_blank: false } })
      const image = readFileSync(path)
      expect(image.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a")
      expect(image.length).toBe(frame.bytes)
      const failed = join(root, "failed.png")
      await client.failed("render_frame", { ...options, camera: "NoSuchCamera", path: failed }, "NOT_FOUND")
      expect(existsSync(failed)).toBe(false)
      expect(readdirSync(join(base, "outside"))).toEqual([])
      expect(readFileSync(path).equals(image)).toBe(true)
      expect((await client.ok("scene_validate", { session })).ok).toBe(true)
    } finally {
      await client.ok("session_shutdown", { session })
    }
  } finally {
    await client.close()
  }
}, 120_000)

test.runIf(process.env.BAKU_TEST_BIN)("the skill's rigid-body example uses advertised fields, lands on the floor and clears its cache", async () => {
  const skill = readFileSync(join(repo, "skills", "baku", "SKILL.md"), "utf8")
  const example = skill.match(/```json\n(\{[^\n]*"RIGIDBODY"[^\n]*\})\n```/)
  expect(example, "missing direct bake_physics example").not.toBeNull()
  const args = JSON.parse(example![1]!) as Record<string, unknown>
  expect(args).toEqual({ session: "<session>", kind: "RIGIDBODY", frame_start: 1, frame_end: 60 })
  const { client, session } = await pinnedClient()
  try {
    const list = (await client.request("tools/list", {})) as {
      tools: { name: string; inputSchema: { properties: Record<string, { enum?: unknown[] }> } }[]
    }
    const fields = list.tools.find((t) => t.name === "bake_physics")!.inputSchema.properties
    for (const key of Object.keys(args)) expect(Object.hasOwn(fields, key), key).toBe(true)
    expect(fields.kind?.enum).toContain(args.kind)
    await client.ok("session_reset", { session, fps: 24, width: 96, height: 96 })
    try {
      await client.ok("script_run", {
        session,
        code: `
          C.scene.frame_start=1; C.scene.frame_end=60
          bpy.ops.mesh.primitive_cube_add({size:1,location:[0,0,-0.1]})
          C.object.name="Pad"; C.object.scale=[6,6,0.2]
          bpy.ops.object.transform_apply({location:false,rotation:false,scale:true})
          bpy.ops.rigidbody.object_add({type:"PASSIVE"})
          C.object.rigid_body.collision_shape="BOX"
          bpy.ops.mesh.primitive_uv_sphere_add({radius:0.2,location:[0,0,2]})
          C.object.name="Ball"
          bpy.ops.rigidbody.object_add({type:"ACTIVE"})
          C.object.rigid_body.collision_shape="SPHERE"
          C.view_layer.update()
        `,
      })
      const baked = await client.ok("bake_physics", { ...args, session })
      expect(baked).toMatchObject({ solver: "BULLET", count: 1, total_frames: 60, errors: [] })
      const heights = await client.ok("script_run", {
        session,
        code: `
          return [1,13,60].map(frame => {
            C.scene.frame_set(frame)
            C.view_layer.update()
            return D.objects.get("Ball").matrix_world.translation[2]
          })
        `,
      })
      const [start, falling, settled] = heights.result as [number, number, number]
      expect(start).toBeCloseTo(2)
      expect(falling).toBeGreaterThan(0.2)
      expect(falling).toBeLessThan(1.5)
      expect(settled).toBeCloseTo(0.2, 2)
      const cleared = await client.ok("bake_clear", { session, kind: args.kind })
      expect(cleared).toMatchObject({ cleared_count: 1, remaining_baked_point_caches: 0, errors: [] })
    } finally {
      await client.ok("session_shutdown", { session })
    }
  } finally {
    await client.close()
  }
}, 120_000)

test.runIf(process.env.BAKU_TEST_BIN)("unpacked packaged command keeps two disposable sessions across a restart, renders a tiny fixture in place, and cleans up", async () => {
  const { base, root, stateDir, outside } = world()
  const info = await resolveBinary({ optionPath: process.env.BAKU_TEST_BIN!, verify: true, packageRoot: repo, cacheRoot: base })
  expect(info.verified).toBe(true)
  const packagedWrapper = unpackPackage(base)
  expect(packagedWrapper.startsWith(base)).toBe(true)
  const suffix = `${process.pid}-${counter}`
  const firstSession = `pack-a-${suffix}`
  const secondSession = `pack-b-${suffix}`
  const argsFor = (session: string) => pinnedArgs(info, session)

  try {
    const legacyFirst = await McpClient.start({
      base,
      root,
      real: true,
      legacy: true,
      wrapper: packagedWrapper,
      pinned: argsFor(firstSession),
    })
    let legacyFirstCreated = false
    try {
      await legacyFirst.ok("session_reset", { width: 32, height: 24, samples: 1 })
      legacyFirstCreated = true
      expect((await legacyFirst.ok("session_info", {})).session_id).toBe(firstSession)
      expect(await waitForRendererSessions(info, stateDir, [firstSession])).toEqual([firstSession])
    } finally {
      try {
        await shutdownLegacySession(info, stateDir, legacyFirst, firstSession, legacyFirstCreated)
      } finally {
        await legacyFirst.close()
      }
    }

    const legacyRestarted = await McpClient.start({
      base,
      root,
      real: true,
      legacy: true,
      wrapper: packagedWrapper,
      pinned: argsFor(secondSession),
    })
    let legacyRestartedCreated = false
    try {
      await legacyRestarted.ok("session_reset", { width: 32, height: 24, samples: 1 })
      legacyRestartedCreated = true
      expect((await legacyRestarted.ok("session_info", {})).session_id).toBe(secondSession)
      expect(await waitForRendererSessions(info, stateDir, [secondSession])).toEqual([secondSession])
    } finally {
      try {
        await shutdownLegacySession(info, stateDir, legacyRestarted, secondSession, legacyRestartedCreated)
      } finally {
        await legacyRestarted.close()
      }
    }

    const modernFirst = await McpClient.start({
      base,
      root,
      real: true,
      wrapper: packagedWrapper,
      pinned: argsFor(firstSession),
    })
    try {
      await modernFirst.ok("session_reset", { session: firstSession, width: 96, height: 64, samples: 2 })
      await modernFirst.ok("session_reset", { session: secondSession, width: 64, height: 48, samples: 1 })
      expect((await modernFirst.ok("session_info", { session: firstSession })).session_id).toBe(firstSession)
      expect((await modernFirst.ok("session_info", { session: secondSession })).session_id).toBe(secondSession)
      await modernFirst.ok("script_run", {
        session: firstSession,
        code: `
          bpy.ops.mesh.primitive_cube_add({size:2})
          C.object.name="SweepCube"
          bpy.ops.object.light_add({type:"POINT",location:[2,-3,4]})
          C.object.data.energy=750
          bpy.ops.object.camera_add({location:[4,-5,3]})
          C.object.rotation_euler=Vector([0,0,0]).sub(C.object.location).to_track_quat("-Z","Y").to_euler()
          C.scene.camera=C.object
          C.scene.render.engine="CYCLES"
          C.scene.cycles.device="CPU"
        `,
      })
      const beforeInventory = Object.keys(filesUnder(base)).sort()
      const output = join(root, "renders", "tiny.png")
      const outputInventoryPath = relative(base, output).split(sep).join("/")
      const frame = await modernFirst.ok("render_frame", {
        session: firstSession,
        path: output,
        width: 96,
        height: 64,
        file_format: "PNG",
        engine: "CYCLES",
        device: "CPU",
        samples: 2,
        attach: "none",
      })
      expect(frame).toMatchObject({
        path: output,
        width: 96,
        height: 64,
        file_format: "PNG",
        device: "CPU",
        engine: "CYCLES",
        stats: { is_blank: false },
      })
      const bytes = readFileSync(output)
      expect(decodePng(bytes)).toMatchObject({ format: "PNG", width: 96, height: 64 })
      expect(bytes.length).toBe(frame.bytes)
      const delta = inventoryDelta(beforeInventory, Object.keys(filesUnder(base)).sort())
      expect(delta.removed).toEqual([])
      expect(delta.created).toContain(outputInventoryPath)
      expect(unexpectedInventory(delta.created, outputInventoryPath)).toEqual([])
      expect(readdirSync(outside)).toEqual([])
    } finally {
      await modernFirst.close()
    }

    const modernRestarted = await McpClient.start({
      base,
      root,
      real: true,
      wrapper: packagedWrapper,
      pinned: argsFor(secondSession),
    })
    try {
      expect((await modernRestarted.ok("session_info", { session: firstSession })).session_id).toBe(firstSession)
      expect((await modernRestarted.ok("session_info", { session: secondSession })).session_id).toBe(secondSession)
      expect(JSON.stringify((await modernRestarted.ok("scene_inspect", { session: firstSession, type_filter: "MESH" })).objects)).toContain("SweepCube")
      expect(JSON.stringify((await modernRestarted.ok("scene_inspect", { session: secondSession, type_filter: "MESH" })).objects)).not.toContain("SweepCube")
      expect(await waitForRendererSessions(info, stateDir, [firstSession, secondSession])).toEqual([firstSession, secondSession].sort())
      await shutdownModernSessions(info, stateDir, modernRestarted, [firstSession, secondSession])
    } finally {
      await modernRestarted.close()
    }
  } finally {
    await cleanupDedicatedRuntime(info, stateDir)
    rmSync(base, { recursive: true, force: true })
  }
  expect(existsSync(base)).toBe(false)
}, 180_000)

test.runIf(process.env.BAKU_TEST_BIN)("restart initialization failure closes its child and outer cleanup stops retained sessions", async () => {
  const { base, root, stateDir } = world()
  const info = await resolveBinary({ optionPath: process.env.BAKU_TEST_BIN!, verify: true, packageRoot: repo, cacheRoot: base })
  expect(info.verified).toBe(true)
  const packagedWrapper = unpackPackage(base)
  const suffix = `${process.pid}-${counter}`
  const firstSession = `fault-a-${suffix}`
  const secondSession = `fault-b-${suffix}`
  const pidFile = join(base, "fault-init.pid")
  try {
    const retained = await McpClient.start({
      base,
      root,
      real: true,
      wrapper: packagedWrapper,
      pinned: pinnedArgs(info, firstSession),
    })
    try {
      await retained.ok("session_reset", { session: firstSession, width: 32, height: 24, samples: 1 })
      await retained.ok("session_reset", { session: secondSession, width: 32, height: 24, samples: 1 })
    } finally {
      await retained.close()
    }
    expect(await waitForRendererSessions(info, stateDir, [firstSession, secondSession])).toEqual([firstSession, secondSession].sort())

    let failure: unknown
    try {
      await McpClient.start({
        base,
        root,
        real: true,
        wrapper: writeInitializationFaultWrapper(base, pidFile),
        pinned: pinnedArgs(info, secondSession),
      })
    } catch (error) {
      failure = error
    }
    expect(failure).toMatchObject({ code: -32002, message: "injected initialization failure" })
    const pid = Number(readFileSync(pidFile, "utf8").trim())
    expect(await waitForProcessExit(pid), "failed initialization child exited").toBe(true)
    expect(await waitForRendererSessions(info, stateDir, [firstSession, secondSession])).toEqual([firstSession, secondSession].sort())
  } finally {
    await cleanupDedicatedRuntime(info, stateDir)
    rmSync(base, { recursive: true, force: true })
  }
  expect(existsSync(base)).toBe(false)
}, 180_000)

test.runIf(process.env.BAKU_TEST_BIN)("a reset whose reply is lost before tracking is still stopped by outer cleanup", async () => {
  const { base, root, stateDir } = world()
  const info = await resolveBinary({ optionPath: process.env.BAKU_TEST_BIN!, verify: true, packageRoot: repo, cacheRoot: base })
  expect(info.verified).toBe(true)
  const packagedWrapper = unpackPackage(base)
  const suffix = `${process.pid}-${counter}`
  const firstSession = `reply-a-${suffix}`
  const secondSession = `reply-b-${suffix}`
  try {
    const client = await McpClient.start({
      base,
      root,
      real: true,
      wrapper: writeLostReplyWrapper(base, packagedWrapper, secondSession),
      pinned: pinnedArgs(info, firstSession),
    })
    let failure: unknown
    try {
      await client.ok("session_reset", { session: firstSession, width: 32, height: 24, samples: 1 })
      try {
        await client.ok("session_reset", { session: secondSession, width: 32, height: 24, samples: 1 })
      } catch (error) {
        failure = error
      }
      expect(failure).toBeInstanceOf(Error)
      expect((failure as Error).message).toContain("injected lost session_reset reply")
      expect((failure as Error & { cause?: unknown }).cause).toMatchObject({ code: -32001, message: "injected lost session_reset reply" })
      expect(await waitForRendererSessions(info, stateDir, [firstSession, secondSession])).toEqual([firstSession, secondSession].sort())
    } finally {
      await client.close()
    }
  } finally {
    await cleanupDedicatedRuntime(info, stateDir)
    rmSync(base, { recursive: true, force: true })
  }
  expect(existsSync(base)).toBe(false)
}, 180_000)

test("output inventory rejects a planted file outside the workspace", () => {
  const { base, root } = world()
  const before = Object.keys(filesUnder(base)).sort()
  mkdirSync(join(root, "renders"), { recursive: true })
  writeFileSync(join(root, "renders", "tiny.png"), "expected")
  writeFileSync(join(base, "unexpected.png"), "planted outside the workspace")
  const delta = inventoryDelta(before, Object.keys(filesUnder(base)).sort())
  expect(delta.removed).toEqual([])
  expect(delta.created).toEqual(["unexpected.png", "workspace/renders/tiny.png"])
  expect(unexpectedInventory(delta.created, "workspace/renders/tiny.png")).toEqual(["unexpected.png"])
  expect(
    unexpectedInventory(
      ["state/runtime.log", "config/session.json", "cache/entry", "xdg-data/cache.json", "workspace/renders/tiny.png"],
      "workspace/renders/tiny.png",
    ),
  ).toEqual([])
})

describe("synthetic Baku MCP through bin/mcp.mjs", () => {
  test("tool catalogue matches the manifest and classifies read, modifying and local export tools", async () => {
    const { base, root } = world()
    const client = await McpClient.start({ base, root })
    try {
      const discovered = await client.request("server/discover", {})
      expect(JSON.stringify(discovered)).toContain("2026-07-28")
      const initialized = (await client.request("initialize", { protocolVersion: "2025-11-25" })) as { serverInfo?: { name?: string } }
      expect(initialized.serverInfo?.name).toBe("baku")

      const listed = await client.toolsList()
      const liveNames = liveTools.tools.map((tool) => tool.name).sort()
      expect(listed.map((tool) => tool.name).sort()).toEqual(liveNames)
      const manifestNames = Object.keys(pkg.capabilities.methods)
        .filter((name) => name.startsWith("mcp:"))
        .map((name) => name.slice(4))
        .sort()
      expect(manifestNames).toEqual(liveNames)
      expect(Object.keys(pkg.capabilities.methods).sort()).toEqual(["report", "status", ...manifestNames.map((name) => `mcp:${name}`)].sort())
      expect(Object.keys(syntheticCases.tools).sort()).toEqual(liveNames)
      for (const name of liveNames) {
        expect(syntheticCases.tools[name]?.expectedClass, name).toBe(pkg.capabilities.methods[`mcp:${name}`]?.class)
      }
      expect(new Set(Object.values(syntheticCases.tools).map((entry) => entry.expectedEffect))).toEqual(
        new Set(["read", "modify", "local-export", "delete", "admin"]),
      )
      expect(new Set(syntheticCases.negative.map((entry) => entry.caseId)).size).toBe(syntheticCases.negative.length)

      const readTools = listed.filter((tool) => tool.readOnlyHint === true).map((tool) => tool.name)
      const manifestRead = manifestNames.filter((name) => pkg.capabilities.methods[`mcp:${name}`]?.class === "read")
      const localExports = ["asset_export", "image_save", "render_contact_sheet", "render_frame", "render_sequence"]
      const deletes = ["bake_clear", "session_shutdown"]
      const admins = ["script_run"]
      expect(readTools.sort()).toEqual([...manifestRead].sort())
      for (const name of localExports) {
        expect(pkg.capabilities.methods[`mcp:${name}`]?.class).toBe("export")
        expect(listed.find((tool) => tool.name === name)?.readOnlyHint, `${name} writes local files, so it is not read-only`).toBe(false)
      }
      expect(pkg.capabilities.methods["mcp:asset_catalog"]?.class).toBe("write")
      expect(listed.find((tool) => tool.name === "asset_catalog")?.readOnlyHint).toBe(false)
      for (const name of deletes) expect(pkg.capabilities.methods[`mcp:${name}`]?.class).toBe("delete")
      for (const name of admins) expect(pkg.capabilities.methods[`mcp:${name}`]?.class).toBe("admin")
      expect(manifestRead).not.toContain("asset_catalog")
    } finally {
      await client.close()
    }
  })

  test("every declared tool has a positive synthetic path with its observable effect", async () => {
    const { base, root, stateDir } = world()
    writeFileSync(join(root, "assets", "scene.blend"), "BLEND\n")
    writeFileSync(join(root, "assets", "model.blend"), "LIB\n")
    writeFileSync(join(root, "assets", "asset.glb"), "GLB\n")
    const client = await McpClient.start({ base, root })
    const seen = new Set<string>()
    let sequenceJob = ""
    const run = async (tool: string, args: Record<string, unknown>, effect?: (before: string, after: string, filesBefore: Record<string, string>, filesAfter: Record<string, string>) => void) => {
      seen.add(tool)
      const fixtureCase = syntheticCases.tools[tool]
      expect(fixtureCase, `${tool} has a fixture row`).toBeDefined()
      expect(args, `${tool} uses the deterministic fixture input`).toEqual(fixtureCase?.positive)
      const before = JSON.stringify(readEffectiveState(stateDir))
      const filesBefore = filesUnder(root)
      const output = await client.ok(tool, args)
      const after = JSON.stringify(readEffectiveState(stateDir))
      const filesAfter = filesUnder(root)
      const declaredClass = pkg.capabilities.methods[`mcp:${tool}`]?.class
      expect(declaredClass, tool).toBeDefined()
      expect(declaredClass, tool).toBe(fixtureCase?.expectedClass)
      if (declaredClass === "read") {
        expect(after, `${tool} is class read and must not change fake state`).toBe(before)
        expect(filesAfter, `${tool} is class read and must not write files`).toEqual(filesBefore)
      }
      effect?.(before, after, filesBefore, filesAfter)
      return output
    }
    try {
      await run("session_open", { session: "main", path: "assets/scene.blend" }, (before, after) => {
        expect(before).not.toBe(after)
        expect(after).toContain('"scene.blend"')
      })
      await run("session_reset", { session: "other" }, (before, after, filesBefore, filesAfter) => {
        expect(before).not.toBe(after)
        expect(filesAfter).toEqual(filesBefore)
      })
      expect((await run("session_list", {})).sessions).toHaveLength(2)
      expect((await run("session_ping", { session: "main" })).blender_version).toBe("5.3.0")
      expect((await run("session_info", { session: "main" })).session).toBe("main")
      await run("session_save", { session: "main", path: "saves/main.blend" }, (_before, _after, _fb, filesAfter) => {
        expect(filesAfter["saves/main.blend"]).toContain("BLENDER")
      })
      expect((await run("scene_inspect", { session: "main" })).count).toBe(3)
      expect((await run("scene_object_inspect", { session: "main", name: "Cube" })).object).toMatchObject({ name: "Cube" })
      expect((await run("scene_overlaps", { session: "main", objects: ["Cube"] })).overlaps).toEqual([])
      expect((await run("scene_validate", { session: "main" })).valid).toBe(true)
      expect((await run("camera_project", { session: "main", objects: ["Cube"] })).points).toEqual([])
      await run("camera_fit", { session: "main", points: [], apply: true }, (before, after) => {
        expect(before).not.toBe(after)
      })
      await run("mesh_bmesh_ops", { session: "main", ops: "subdivide" }, (before, after) => {
        expect(before).not.toBe(after)
      })
      await run("snapshot_save", { session: "main", name: "base" }, (_before, after) => {
        expect(after).toContain('"base"')
      })
      expect((await run("snapshot_diff", { session: "main" })).added).toEqual([])
      await run("script_run", { session: "main", code: "ADD_OBJECT" }, (_before, after) => {
        expect(after).toContain("ScriptObject")
      })
      for (const [tool, path] of [
        ["render_frame", "frame.png"],
        ["render_contact_sheet", "sheet.png"],
        ["render_sequence", "sequence.mp4"],
        ["image_save", "image.png"],
        ["asset_export", "model.glb"],
      ] as const) {
        const beforeObjects = JSON.stringify((readState(stateDir).sessions as Record<string, { objects: unknown[] }>).main?.objects)
        const output = await run(
          tool,
          tool === "render_contact_sheet" ? { session: "main", path, views: [{ label: "hero" }] } : { session: "main", path },
          (_before, after, _filesBefore, filesAfter) => {
            expect(filesAfter[`out/${path}`], `${tool} wrote its local export`).toBeDefined()
            const afterObjects = JSON.stringify((JSON.parse(after).sessions as Record<string, { objects: unknown[] }>).main?.objects)
            expect(afterObjects, `${tool} leaves the scene unchanged`).toBe(beforeObjects)
          },
        )
        expect(output.path, tool).toBe(join(root, "out", path))
        if (tool === "render_sequence") sequenceJob = String(output.job_id)
      }
      await run("bake_physics", { session: "main", type: "CLOTH" }, (_before, after) => {
        expect(after).toContain("CLOTH")
      })
      await run("bake_clear", { session: "main" }, (_before, after) => {
        expect(after).not.toContain("CLOTH")
      })
      expect((await run("asset_library", {})).assets).toEqual(["asset.glb", "model.blend", "scene.blend"])
      await run("asset_catalog", { path: "." }, (_before, after) => {
        expect(after).toContain("assetCatalog")
      })
      await run("asset_load", { session: "main", path: "model.blend" }, (before, after) => {
        expect(before).not.toBe(after)
        expect(after).toContain('"model.blend"')
      })
      await run("asset_import", { session: "main", path: "asset.glb" }, (before, after) => {
        expect(before).not.toBe(after)
        expect(after).toContain('"asset.glb"')
      })
      expect((await run("schema_search", { query: "render" })).results).toEqual([])
      expect((await run("schema_describe", { name: "Image" })).name).toBe("Image")
      expect((await run("ba_describe", { command: "render.frame" })).command).toBe("render.frame")
      expect((await run("config_get", {})).config).toEqual({})
      await run("config_set", { values: { samples: 8 } }, (_before, after) => {
        expect((JSON.parse(after) as { config: unknown }).config).toEqual({ samples: 8 })
      })
      expect((await run("job_list", {})).jobs).toHaveLength(1)
      expect((await run("job_status", { job_id: sequenceJob })).status).toBe("complete")
      expect((await run("job_wait", { job_id: sequenceJob })).status).toBe("complete")
      expect((await run("job_cancel", { job_id: sequenceJob })).cancelled).toBe(false)
      await run("task", { id: "task-a", title: "Review", status: "open" }, (_before, after) => {
        expect(after).toContain('"task-a"')
      })
      await run("put", { key: "note", value: { a: 1 } }, (_before, after) => {
        expect(after).toContain('"note"')
      })
      expect((await run("wait", {})).tasks).toHaveLength(1)
      await run("snapshot_restore", { session: "main", name: "base" }, (before, after) => {
        expect(before).not.toBe(after)
        const objects = ((JSON.parse(after).sessions as Record<string, { objects: { name: string }[] }>).main?.objects ?? []).map((object) => object.name)
        expect(objects).toEqual(["Cube", "Camera", "scene.blend"])
      })
      await run("session_shutdown", { session: "other" }, (_before, after) => {
        expect(after).not.toContain('"other"')
        expect(after).toContain('"main"')
      })
      expect(seen.size).toBe(liveTools.tools.length)
      expect([...seen].sort()).toEqual(Object.keys(syntheticCases.tools).sort())
    } finally {
      await client.close()
    }
  })

  test("sessions are selected, owned per name, and probed with the configured default", async () => {
    const { base, root, stateDir } = world()
    const client = await McpClient.start({ base, root, session: "film" })
    try {
      const film = await client.ok("session_reset", { session: "film" })
      expect(film.session).toBe("film")
      await client.ok("session_reset", { session: "other" })
      await client.ok("script_run", { session: "film", code: "ADD_OBJECT" })
      const other = await client.ok("scene_inspect", { session: "other" })
      expect((other.objects as unknown[]).length).toBe(2)
      const defaultCall = await client.ok("scene_inspect", {})
      expect(defaultCall.session).toBe("film")
      expect((defaultCall.objects as { name: string }[]).some((object) => object.name === "ScriptObject")).toBe(true)
      await client.failed("scene_inspect", { session: "missing" }, "SESSION_NOT_FOUND")
      const anonymous = await client.ok("session_open", {})
      expect(anonymous.session).not.toBe("film")
      expect((await client.ok("session_list", {})).sessions).toHaveLength(3)

      const live = await readLiveStatus(fake, "film", stateDir)
      expect(live.blenderVersion).toBe("5.3.0")
      const probeEnv = { ...process.env, BAKU_RUNTIME_DIR: stateDir, BAKU_FAKE_STATE_DIR: stateDir }
      const filmProbe = spawnSync(fake, ["--session", "film", "--no-start", "session.ping"], { env: probeEnv, encoding: "utf8" })
      expect(filmProbe.status).toBe(0)
      expect(JSON.parse(filmProbe.stdout)).toMatchObject({ ok: true, session: "film" })
      const missingProbe = spawnSync(fake, ["--session", "missing", "--no-start", "session.ping"], { env: probeEnv, encoding: "utf8" })
      expect(missingProbe.status).toBe(1)

      await client.ok("session_shutdown", { session: "film" })
      const listed = (await client.ok("session_list", {})).sessions as { session: string }[]
      expect(listed.map((entry) => entry.session).sort()).toEqual(["other", String(anonymous.session)])
      expect(readState(stateDir).sessions).not.toHaveProperty("film")
    } finally {
      await client.close()
    }
  })

  test("enforces request_key idempotency, run_scripts policy and session_save no-overwrite", async () => {
    const { base, root, stateDir } = world()
    writeFileSync(join(root, "assets", "scripted.blend"), "BLEND\nRUN_SCRIPT\n")
    mkdirSync(join(root, "saves"), { recursive: true })
    writeFileSync(join(root, "saves", "existing.blend"), "KEEP\n")
    const client = await McpClient.start({ base, root })
    try {
      const skipped = await client.ok("session_open", { session: "plain", path: "assets/scripted.blend" })
      expect(skipped.scripts_skipped).toBe(1)
      const plainObjects = (await client.ok("scene_inspect", { session: "plain" })).objects as { name: string }[]
      expect(plainObjects.some((object) => object.name === "FileScript")).toBe(false)

      const ran = await client.ok("session_open", { session: "trusted", path: "assets/scripted.blend", run_scripts: true })
      expect(ran.scripts_run).toBe(1)
      const trustedObjects = (await client.ok("scene_inspect", { session: "trusted" })).objects as { name: string }[]
      expect(trustedObjects.some((object) => object.name === "FileScript")).toBe(true)
      await client.failed("session_open", { session: "bad", run_scripts: true }, "INPUT_INVALID")
      await client.failed("session_open", { session: "bad", path: "assets/scripted.blend", run_scripts: "yes" }, "INPUT_INVALID")

      const first = await client.ok("session_reset", { session: "film", width: 640, request_key: "film-reset-1" })
      expect(first.width).toBe(640)
      await client.ok("script_run", { session: "film", code: "ADD_OBJECT" })
      const retry = await client.ok("session_reset", { session: "film", width: 640, request_key: "film-reset-1" })
      expect(retry).toEqual(first)
      expect((await client.ok("session_info", { session: "film" })).script_runs).toBe(1)
      const filmObjects = (await client.ok("scene_inspect", { session: "film" })).objects as { name: string }[]
      expect(filmObjects.some((object) => object.name === "ScriptObject")).toBe(true)
      await client.failed("session_reset", { session: "film", width: 800, request_key: "film-reset-1" }, "REQUEST_KEY_CONFLICT")
      await client.failed("session_open", { session: "film", path: "assets/scripted.blend", request_key: "film-reset-1" }, "REQUEST_KEY_CONFLICT")
      await client.failed("session_reset", { session: "film", request_key: " " }, "INPUT_INVALID")
      const anonymous = await client.ok("session_reset", { request_key: "anon-1" })
      const anonymousRetry = await client.ok("session_reset", { request_key: "anon-1" })
      expect(anonymousRetry.session).toBe(anonymous.session)

      await client.failed("session_save", { session: "film", path: "saves/existing.blend" }, "PATH_EXISTS")
      expect(readFileSync(join(root, "saves", "existing.blend"), "utf8")).toBe("KEEP\n")
      await client.ok("session_save", { session: "film", path: "saves/new.blend" })
      await client.failed("session_save", { session: "film", path: "saves/new.blend" }, "PATH_EXISTS")
      expect((readState(stateDir) as { dispatches?: Record<string, number> }).dispatches?.session_reset).toBeGreaterThanOrEqual(5)
    } finally {
      await client.close()
    }
  })

  test("asset, script, save and render paths stay inside their workspace scopes", async () => {
    const { base, root, stateDir, outside } = world()
    writeFileSync(join(outside, "keep.txt"), "untouched\n")
    writeFileSync(join(root, "assets", "asset.glb"), "GLB\n")
    const client = await McpClient.start({ base, root })
    const outsideBefore = filesUnder(outside)
    try {
      await client.ok("session_reset", { session: "main" })
      const pathCases = syntheticCases.negative.filter((entry) => entry.code === "PATH_REFUSED")
      expect(pathCases.length).toBeGreaterThanOrEqual(11)
      for (const entry of pathCases) {
        await client.failed(entry.tool, entry.args, entry.code)
      }
      await client.failed("asset_load", { session: "main", path: join(outside, "keep.txt") }, "PATH_REFUSED")
      await client.failed("script_run", { session: "main", path: join(outside, "keep.txt") }, "PATH_REFUSED")
      symlinkSync(outside, join(root, "out", "link"), "dir")
      await client.failed("render_frame", { session: "main", path: "link/escape.png" }, "PATH_REFUSED")
      expect(filesUnder(outside)).toEqual(outsideBefore)
      expect(existsSync(join(outside, "escape.png"))).toBe(false)
      expect(existsSync(join(process.cwd(), "frame.png"))).toBe(false)
      expect((await client.ok("scene_inspect", { session: "main" })).count).toBe(2)

      await client.ok("asset_import", { session: "main", path: "asset.glb" })
      const rendered = await client.ok("render_frame", { session: "main", path: "frame.png" })
      expect(rendered.path).toBe(join(root, "out", "frame.png"))
      expect(existsSync(join(root, "out", "frame.png"))).toBe(true)
      expect(filesUnder(outside)).toEqual(outsideBefore)
      expect(readState(stateDir).sessions).toHaveProperty("main")
    } finally {
      await client.close()
    }
  })

  test("failures, rollback, cancellation and unknown operations return explicit synthetic outcomes", async () => {
    const { base, root, stateDir } = world()
    const client = await McpClient.start({ base, root })
    try {
      await client.ok("session_reset", { session: "main" })
      const unknown = await client.call("missing_tool", {})
      expect(unknown.error?.code).toBe(-32602)
      expect(unknown.error?.message).toContain("UNKNOWN_TOOL")
      await client.failed("scene_object_inspect", { session: "main", name: "Nope" }, "OBJECT_NOT_FOUND")

      writeFileSync(join(stateDir, "control.json"), JSON.stringify({ root, renderFailure: true }))
      const beforeRender = JSON.stringify(readEffectiveState(stateDir))
      await client.failed("render_frame", { session: "main", path: "fail.png" }, "RENDER_FAILED")
      expect(existsSync(join(root, "out", "fail.png"))).toBe(false)
      expect(JSON.stringify(readEffectiveState(stateDir))).toBe(beforeRender)

      writeFileSync(join(stateDir, "control.json"), JSON.stringify({ root, uncertainTools: ["render_frame"] }))
      const beforeUncertain = (readState(stateDir) as { dispatches?: Record<string, number> }).dispatches?.render_frame ?? 0
      await client.failed("render_frame", { session: "main", path: "uncertain.png" }, "UNCERTAIN")
      expect(existsSync(join(root, "out", "uncertain.png"))).toBe(true)
      expect((readState(stateDir) as { dispatches?: Record<string, number> }).dispatches?.render_frame).toBe(beforeUncertain + 1)
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect((readState(stateDir) as { dispatches?: Record<string, number> }).dispatches?.render_frame).toBe(beforeUncertain + 1)

      writeFileSync(join(stateDir, "control.json"), JSON.stringify({ root }))
      const beforeScript = JSON.stringify((readState(stateDir).sessions as Record<string, unknown>).main)
      await client.failed("script_run", { session: "main", code: "FAIL" }, "SCRIPT_FAILED")
      expect(JSON.stringify((readState(stateDir).sessions as Record<string, unknown>).main)).toBe(beforeScript)
      expect(existsSync(join(root, "out", "script-rollback.txt"))).toBe(false)
      const rolledBack = await client.ok("script_run", { session: "main", code: "TEMP", rollback: true })
      expect(rolledBack.rolled_back).toBe(true)
      expect(rolledBack.objects).toBe(2)
      const wrote = await client.ok("script_run", { session: "main", code: "WRITE" })
      expect(existsSync(String(wrote.wrote))).toBe(true)

      const held = await client.ok("render_sequence", { session: "main", path: "held.mp4", background: true, hold: true })
      expect(held.status).toBe("running")
      expect(existsSync(join(root, "out", "held.mp4"))).toBe(false)
      expect((await client.ok("job_status", { job_id: held.job_id })).status).toBe("running")
      expect((await client.ok("job_wait", { job_id: held.job_id })).status).toBe("running")
      expect((await client.ok("job_cancel", { job_id: held.job_id })).status).toBe("cancelled")
      expect(existsSync(join(root, "out", "held.mp4"))).toBe(false)
      const waited = await client.ok("job_wait", { job_id: held.job_id })
      expect(waited.status).toBe("cancelled")
      expect(waited.written).toBe(false)
      await client.failed("job_cancel", { job_id: "missing" }, "JOB_NOT_FOUND")

      const done = await client.ok("render_sequence", { session: "main", path: "done.mp4", background: true })
      expect(done.status).toBe("complete")
      expect(existsSync(join(root, "out", "done.mp4"))).toBe(true)
      expect((await client.ok("job_status", { job_id: done.job_id })).status).toBe("complete")
      expect((await client.ok("job_cancel", { job_id: done.job_id })).cancelled).toBe(false)

      writeFileSync(join(stateDir, "control.json"), JSON.stringify({ root, extraTools: ["rogue_tool"] }))
      const listed = (await client.toolsList()).map((tool) => tool.name)
      expect(listed).toContain("rogue_tool")
      expect(liveTools.tools.map((tool) => tool.name)).not.toContain("rogue_tool")
    } finally {
      await client.close()
    }
  })

  test("the wrapper refuses a tampered pinned binary before spawning it", () => {
    const { base, root, stateDir } = world()
    const result = spawnSync(process.execPath, [wrapper, "--pinned", "0".repeat(64), "1".repeat(64), fake, "mcp"], {
      cwd: base,
      env: { ...process.env, BAKU_FAKE_STATE_DIR: stateDir, BAKU_FAKE_ROOT: root, XDG_DATA_HOME: join(base, "xdg-data") },
      encoding: "utf8",
      timeout: 5_000,
    })
    expect(result.status).toBe(78)
    expect(result.stderr).toContain("BINARY_UNVERIFIED")
  })

  test("a matching pinned wrapper verifies both binaries and proxies the MCP server", async () => {
    const { base, root, stateDir } = world()
    const binDir = join(base, "native")
    mkdirSync(binDir, { recursive: true })
    cpSync(fake, join(binDir, "ba"))
    cpSync(join(repo, "test", "fixtures", "live-tools.json"), join(binDir, "live-tools.json"))
    writeFileSync(join(binDir, "ba-daemon"), "synthetic daemon\n")
    chmodSync(join(binDir, "ba"), 0o755)
    const baHash = spawnSync("sha256sum", [join(binDir, "ba")], { encoding: "utf8" }).stdout.split(/\s+/)[0]!
    const daemonHash = spawnSync("sha256sum", [join(binDir, "ba-daemon")], { encoding: "utf8" }).stdout.split(/\s+/)[0]!
    expect(statSync(join(binDir, "ba")).size).toBeGreaterThan(0)
    const client = await McpClient.start({ base, root, pinned: ["--pinned", baHash, daemonHash, join(binDir, "ba"), "mcp", "--session", "main"] })
    try {
      const tools = await client.toolsList()
      expect(tools.map((tool) => tool.name).sort()).toEqual(liveTools.tools.map((tool) => tool.name).sort())
      expect(readState(stateDir)).toEqual({})
      expect(existsSync(join(stateDir, "state.json"))).toBe(false)
    } finally {
      await client.close()
    }
  })
})
