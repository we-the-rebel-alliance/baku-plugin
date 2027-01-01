import { ROOT as root } from "./isolate.js"
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { OpenCodeClient } from "@opencode/client"
import { Plugin } from "@opencode/plugin"
import { createHostRegistration } from "@we-the-rebel-alliance/plugin-contract/register"
import plugin from "../../src/index.js"

type Client = Omit<OpenCodeClient, "plugin"> & {
  readonly sessions: OpenCodeClient["session"]
  readonly plugin: ((plugin: Plugin.Plugin) => Promise<void>) & OpenCodeClient["plugin"]
  readonly close: () => Promise<void>
}

const repo = fileURLToPath(new URL("../../", import.meta.url))
const SDK = join(repo, "node_modules", "@opencode", "sdk")
const HOST_VERSION = (JSON.parse(readFileSync(join(SDK, "package.json"), "utf8")) as { version: string }).version
const fakePath = join(repo, "test", "fixtures", "fake-baku.mjs")
chmodSync(fakePath, 0o755)
chmodSync(join(repo, "bin", "mcp.mjs"), 0o755)

export const cleanup = () => rmSync(root, { recursive: true, force: true })

let hosts = 0

export async function startHost(
  input: {
    readonly options?: Record<string, unknown>
    readonly config?: Record<string, unknown>
    readonly expectTools?: boolean
    readonly useFakeBinary?: boolean
    readonly pluginRoot?: string
    readonly seed?: (paths: { readonly bakuState: string; readonly bakuRoot: string }) => void
  } = {},
) {
  const loadedPlugin =
    input.pluginRoot === undefined
      ? plugin
      : ((await import(pathToFileURL(join(input.pluginRoot, "dist", "index.js")).href)) as { readonly default: typeof plugin }).default
  const base = join(root, `host-${++hosts}`)
  const work = join(base, "work")
  const bakuState = join(base, "baku-state")
  const bakuRoot = join(bakuState, "workspace")
  for (const dir of [work, bakuState, join(bakuRoot, "assets"), join(bakuRoot, "out")]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(bakuState, "control.json"), JSON.stringify({ root: bakuRoot }))
  input.seed?.({ bakuState, bakuRoot })
  const binaryOptions = input.useFakeBinary === false ? {} : { path: fakePath, verifyBinary: false, runtimeDir: bakuState }
  const hostRegistration = createHostRegistration({
    authenticateInvocation: (request) => ({ sessionID: request.claimedSessionID, agent: "build", consumer: "build", messageID: "msg_host_test_rpc" }),
  })
  const withOptions = Plugin.define({
    id: loadedPlugin.id,
    setup: (ctx) =>
      (loadedPlugin.setup as (context: Plugin.Context, hostRegister?: typeof hostRegistration.register) => ReturnType<typeof plugin.setup>)(
        { ...ctx, options: { ...binaryOptions, ...(input.options ?? {}) } } as never,
        hostRegistration.register,
      ),
  })
  const probes = new Map<string, Plugin.Context>()
  const probe = Plugin.define({ id: "baku.host-test.probe", setup: (ctx) => void probes.set(ctx.location.directory, ctx) })

  const { OpenCode } = (await import(pathToFileURL(join(SDK, "dist", "index.js")).href)) as typeof import("@opencode/sdk")
  const providedConfig = input.config ?? {}
  const experimental = typeof providedConfig.experimental === "object" && providedConfig.experimental !== null ? (providedConfig.experimental as Record<string, unknown>) : {}
  const client: Client = await OpenCode.create({
    plugins: [withOptions, probe],
    app: { version: HOST_VERSION },
    config: { content: JSON.stringify({ ...providedConfig, experimental: { ...experimental, mcp_apps: true } }), directory: join(base, "config"), project: false, claude: false },
    database: { path: join(base, "opencode.db") },
    models: { fetch: false },
    fs: { filewatcher: false },
    log: { level: "error" },
  })
  const location = { directory: work }
  type PermissionPending = { readonly id: string; readonly action: string; readonly resources: readonly string[] }
  const permissions = client.permission as unknown as {
    list(input: { readonly sessionID: string }): Promise<readonly PermissionPending[] | { readonly data: readonly PermissionPending[] }>
    reply(input: { readonly sessionID: string; readonly requestID: string; readonly decision: "once" | "always" | "reject"; readonly message?: string }): Promise<void>
  }
  const host = {
    client,
    location,
    bakuState,
    bakuRoot,
    probe: () => {
      const ctx = probes.get(work)
      if (!ctx) throw new Error("the probe plugin has not loaded")
      return ctx
    },
    readState(): { readonly dispatches?: Readonly<Record<string, number>>; readonly sessions?: Readonly<Record<string, { readonly objects: readonly { readonly name: string }[] }>> } {
      const path = join(bakuState, "state.json")
      return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as never) : {}
    },
    dispatchCount(tool: string): number {
      return host.readState().dispatches?.[tool] ?? 0
    },
    writeControl(patch: Record<string, unknown>) {
      writeFileSync(join(bakuState, "control.json"), JSON.stringify({ root: bakuRoot, ...patch }))
    },
    async createSession() {
      return (await client.sessions.create({ agent: "build", location })).id
    },
    async callMcp(name: string, args: Record<string, unknown>, sessionID?: string) {
      const session = sessionID ?? (await host.createSession())
      try {
        const result = (await (
          client as unknown as {
            experimental: { mcp: { app: { call(input: Record<string, unknown>): Promise<{ data?: unknown }> } } }
          }
        ).experimental.mcp.app.call({ server: "baku", name, arguments: args, sessionID: session, location })) as { data?: unknown } | undefined
        return { ok: true as const, output: result?.data, sessionID: session }
      } catch (cause) {
        const error = cause as { type?: string; message?: string; data?: { code?: string }; _tag?: string }
        return { ok: false as const, code: error.data?.code ?? error.type ?? error._tag ?? "UNAVAILABLE", message: error.message ?? String(cause), sessionID: session }
      }
    },
    async waitPermission(sessionID: string, timeoutMs = 5_000) {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const listed = await permissions.list({ sessionID })
        const pending = Array.isArray(listed) ? listed : (listed as { readonly data: readonly PermissionPending[] }).data
        if (pending.length > 0) return pending.at(-1)
        await Bun.sleep(25)
      }
      return undefined
    },
    async replyPermission(sessionID: string, requestID: string, decision: "once" | "always" | "reject") {
      await permissions.reply({ sessionID, requestID, decision })
    },
    async call(method: string, args: Record<string, unknown>) {
      const sessionID = (await client.sessions.create({ agent: "build", location })).id
      try {
        const answer = (await client.rpc.call({ rpcID: "baku", method, input: { sessionID, input: args as never }, location })) as { output?: unknown } | undefined
        return { ok: true as const, output: answer?.output }
      } catch (cause) {
        const error = cause as { type?: string; message?: string; data?: { code?: string } }
        return { ok: false as const, code: error.data?.code ?? error.type ?? "UNAVAILABLE", message: error.message ?? String(cause) }
      }
    },
    async close() {
      await client.close()
    },
  }
  try {
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      const { data: plugins } = await client.plugin.list({ location })
      const state = plugins.find((entry) => entry.id === loadedPlugin.id)?.state
      if (state?.status === "failed") throw new Error(`Baku plugin failed: ${state.error}`)
      if (state?.status === "active" && probes.has(work)) {
        if (input.expectTools === false) break
        const { data: servers } = await client.mcp.list({ location })
        const connected = servers.some((s) => s.name === "baku" && s.status.status === "connected")
        if (connected && (await probes.get(work)!.tool.list()).some((t) => t.id === "baku_scene_inspect")) break
      }
      await Bun.sleep(50)
    }
  } catch (error) {
    await host.close().catch(() => {})
    throw error
  }
  return host
}
