import type { Plugin } from "@opencode/plugin"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { errorText } from "../constants.js"
import type { Options, ParseResult } from "../options.js"
import { packageRoot } from "../package.js"
import { reasonOf } from "../redact.js"
import { hostOf, type Report } from "../report.js"
import { buildReport, readReport } from "../report-build.js"
import {
  defaultCacheRoot,
  probeVersion,
  readLiveStatus,
  resolveBinary,
  type BakuLiveStatus,
  type BakuProbe,
  type BinaryInfo,
} from "./binary.js"
import { registerServer, resolveRuntimeDir, resolveServerEntry, serverEnvironment, type ServerSource } from "./server.js"

function cachedLive(getBin: () => string | undefined, session: string, runtimeDir?: string) {
  let value: { bin: string; at: number; live: BakuLiveStatus } | undefined
  return async (force = false): Promise<BakuLiveStatus> => {
    const bin = getBin()
    if (bin === undefined) {
      return { daemons: [], blenderVersion: null, gpu: null, reason: "no ba binary resolved" }
    }
    if (!force && value !== undefined && value.bin === bin && Date.now() - value.at < 3_000) return value.live
    const live = await readLiveStatus(bin, session, runtimeDir)
    value = { bin, at: Date.now(), live }
    return live
  }
}

export interface BakuProvider {
  readonly options: Options | undefined
  readonly binary: BinaryInfo | undefined
  readonly cacheRoot: string
  readonly runtimeDir: string | undefined
  readonly isAvailable: () => boolean
  readonly setBinary: (info: BinaryInfo) => Promise<void>
  readonly report: (unguardedAgents: readonly string[], extraProblems?: readonly string[]) => Promise<Report>
  readonly live: (force?: boolean) => Promise<BakuLiveStatus>
  readonly problems: () => readonly string[]
  readonly dispose: () => Promise<void>
}

export async function createProvider(ctx: Plugin.Context, manifest: Manifest, parsed: ParseResult): Promise<BakuProvider> {
  const host = hostOf(manifest, ctx.app.version)
  const options = parsed.ok ? parsed.options : undefined
  const level = options?.access ?? "all"
  const cacheRoot = options?.installDir ?? defaultCacheRoot()
  const runtimeDir = resolveRuntimeDir(options?.runtimeDir)
  const problems = new Map<string, string>()
  if (!parsed.ok) problems.set("options", parsed.problem)

  let binary: BinaryInfo | undefined
  let binaryProblem: string | undefined
  let probe: BakuProbe | undefined
  let source: ServerSource | undefined

  if (options !== undefined) {
    try {
      // Local check only during setup: never download over the network on startup.
      binary = await resolveBinary({
        ...(options.path ? { optionPath: options.path } : {}),
        verify: options.verifyBinary,
        packageRoot,
        cacheRoot,
      })
      probe = await probeVersion(binary.path, serverEnvironment({ runtimeDir }))
    } catch (error) {
      binaryProblem = error instanceof Error && "code" in error ? error.message : errorText("BINARY_MISSING", reasonOf(error), "Run /baku-install, then restart OpenCode.")
    }
  }

  let entry: { readonly command: readonly string[]; readonly environment: Record<string, string> } | undefined
  if (options !== undefined && binary !== undefined) {
    entry = resolveServerEntry(binary, { session: options.session, noOutputSchema: options.noOutputSchema, runtimeDir })
  }
  const runtimeMissing = options !== undefined && binary !== undefined && entry === undefined

  const serverRegistration = await registerServer(ctx.mcp, entry, (recorded, problem) => {
    source = recorded
    if (problem === undefined) problems.delete("server")
    else problems.set("server", problem)
    // A person's own entry starts without this runtime.
    if (runtimeMissing && recorded === undefined) {
      problems.set(
        "runtime",
        errorText(
          "SERVER_NOT_REGISTERED",
          "Node is missing and OpenCode's runtime is unavailable, so the baku MCP server cannot start.",
          "Install Node.js 20 or newer, or restart OpenCode.",
        ),
      )
    } else problems.delete("runtime")
  })

  const live = cachedLive(() => binary?.path, options?.session ?? "main", runtimeDir)

  return {
    options,
    get binary() {
      return binary
    },
    cacheRoot,
    runtimeDir,
    isAvailable: () => binary !== undefined || source?.type === "adopted",
    setBinary: async (info: BinaryInfo) => {
      binary = info
      binaryProblem = undefined
      probe = await probeVersion(info.path, serverEnvironment({ runtimeDir }))
    },
    live,
    problems: () => [...(binaryProblem ? [binaryProblem] : []), ...problems.values()],
    report: async (unguardedAgents, extraProblems = []) => {
      const baseBinary = {
        path: binary?.path ?? null,
        version: binary?.version ?? null,
        source: binary?.source ?? null,
        verified: binary?.verified ?? false,
        tested: binary?.tested ?? false,
        supported: binary?.supported ?? false,
      }
      if (options === undefined) {
        return buildReport(manifest, {
          host,
          level,
          binary: baseBinary,
          ...(binaryProblem ? { binaryProblem } : {}),
          ...(source ? { source } : {}),
          unguardedAgents,
          problems: [...problems.values(), ...extraProblems],
        })
      }
      return readReport(manifest, ctx, {
        host,
        level,
        binary: baseBinary,
        ...(binaryProblem ? { binaryProblem } : {}),
        ...(probe ? { probe } : {}),
        ...(source ? { source } : {}),
        unguardedAgents,
        problems: [...problems.values(), ...extraProblems],
        live: () => live(false),
      })
    },
    dispose: async () => {
      await serverRegistration.dispose().catch(() => undefined)
    },
  }
}
