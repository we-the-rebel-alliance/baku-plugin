import type { Plugin } from "@opencode/plugin"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { bakuError, errorText } from "../constants.js"
import type { Options, ParseResult } from "../options.js"
import { packageRoot } from "../package.js"
import { reasonOf } from "../redact.js"
import { hostOf, type HostCheck, type Report } from "../report.js"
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
import { registerServer, resolveRuntimeDir, serverCommand, serverEnvironment, type ServerSource } from "./server.js"

function cachedLive(bin: string | undefined, session: string, runtimeDir?: string) {
  let value: { at: number; live: BakuLiveStatus } | undefined
  return async (force = false): Promise<BakuLiveStatus> => {
    if (bin === undefined) {
      return { daemons: [], sessionRunning: false, blenderVersion: null, gpu: null, reason: "no ba binary resolved" }
    }
    if (!force && value !== undefined && Date.now() - value.at < 3_000) return value.live
    const live = await readLiveStatus(bin, session, runtimeDir)
    value = { at: Date.now(), live }
    return live
  }
}

export interface BakuProvider {
  readonly options: Options | undefined
  readonly host: HostCheck
  readonly binary: BinaryInfo | undefined
  readonly cacheRoot: string
  readonly runtimeDir: string | undefined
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
  const setProblem = (area: string) => (problem: string | undefined) => void (problem ? problems.set(area, problem) : problems.delete(area))

  let binary: BinaryInfo | undefined
  let binaryProblem: string | undefined
  let probe: BakuProbe | null = null
  let source: ServerSource | undefined

  if (options !== undefined) {
    try {
      binary = await resolveBinary({
        ...(options.path ? { optionPath: options.path } : {}),
        verify: options.verifyBinary,
        packageRoot,
        cacheRoot,
        mayDownload: () => {
          if (level !== "all") {
            throw bakuError(
              "BINARY_MISSING",
              `Baku is not installed yet, and automatic download is disabled at access "${level}".`,
              "Run /baku-install, then restart OpenCode.",
            )
          }
        },
      })
      probe = await probeVersion(binary.path, serverEnvironment({ runtimeDir }))
    } catch (error) {
      binaryProblem = error instanceof Error && "code" in error ? error.message : errorText("BINARY_MISSING", reasonOf(error), "Run /baku-install, then restart OpenCode.")
    }
  }

  const entry =
    options !== undefined && binary !== undefined
      ? { command: serverCommand(binary, options), environment: serverEnvironment({ runtimeDir }) }
      : undefined

  const serverRegistration = await registerServer(ctx.mcp, entry, (recorded, problem) => {
    source = recorded
    setProblem("server")(problem)
  })

  const live = cachedLive(binary?.path, options?.session ?? "main", runtimeDir)

  return {
    options,
    host,
    binary,
    cacheRoot,
    runtimeDir,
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
