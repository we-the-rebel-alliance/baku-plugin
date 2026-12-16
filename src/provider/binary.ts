import { execFile } from "node:child_process"
import { existsSync, lstatSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { bakuError, PINNED_VERSION } from "../constants.js"
import {
  installBaku,
  installRootFor,
  platformKey,
  platformLabel,
  readBakuPin,
  verifyTargetDir,
  type TargetPin,
} from "./native.js"

export type BinarySource = "package" | "option" | "environment"

export interface BinaryInfo {
  readonly path: string
  readonly version: string | null
  readonly source: BinarySource
  readonly verified: boolean
  readonly platform: string
  readonly supported: boolean
  readonly tested: boolean
  readonly pinnedBaSha256?: string
  readonly pinnedDaemonSha256?: string
}

export interface BakuProbe {
  readonly version: string | null
  readonly tested: boolean
}

interface BakuGpuInfo {
  readonly enabled: boolean
  readonly backend: string | null
  readonly cyclesDevice: string | null
  readonly reason: string | null
}

export interface BakuLiveStatus {
  readonly daemons: readonly { readonly sessionId: string; readonly pid?: number; readonly idleSeconds?: number }[]
  readonly sessionRunning: boolean
  readonly blenderVersion: string | null
  readonly gpu: BakuGpuInfo | null
  readonly reason?: string
}

export function defaultCacheRoot(
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir(),
  platform: string = process.platform,
): string {
  const base = env.XDG_CACHE_HOME ?? (platform === "darwin" ? join(home, "Library", "Caches") : join(home, ".cache"))
  return join(base, "baku-plugin")
}

function checkExecutable(filePath: string, platform: string = process.platform): string {
  const stat = lstatSync(filePath)
  if (!stat.isFile()) {
    throw bakuError("BINARY_UNVERIFIED", `the binary at ${filePath} is not a regular file.`, "Run /baku-install or fix file permissions.")
  }
  if (platform !== "win32") {
    const mode = stat.mode & 0o7777
    if ((mode & 0o100) === 0 || (mode & 0o022) !== 0) {
      throw bakuError("BINARY_UNVERIFIED", `the binary at ${filePath} is not a safe executable (mode ${mode.toString(8)}).`, "Run /baku-install or fix file permissions.")
    }
  }
  return filePath
}

function pinMatch(baPath: string, target: TargetPin | undefined): boolean {
  if (target === undefined) return false
  const root = dirname(dirname(realpathSync(baPath)))
  return verifyTargetDir(root, target).ok
}

function existingUserBaku(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  target: TargetPin | undefined,
  platform: string = process.platform,
): string | undefined {
  if (target === undefined) return undefined
  const exe = platform === "win32" ? "ba.exe" : "ba"
  const candidates = [
    env.BAKU_PREFIX ? join(env.BAKU_PREFIX, "current", "bin", exe) : undefined,
    join(home, ".local", "bin", exe),
    platform === "win32" ? undefined : "/workspaces/cache/baku/current/bin/ba",
  ].filter((entry): entry is string => entry !== undefined)
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    try {
      const resolved = realpathSync(candidate)
      if (pinMatch(resolved, target)) {
        checkExecutable(resolved, platform)
        return resolved
      }
    } catch {
      // Ignore unverified candidates on user PATH and fall back to cache/download.
    }
  }
  return undefined
}

interface ResolveInput {
  readonly optionPath?: string
  readonly verify?: boolean
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly platform?: string
  readonly arch?: string
  readonly packageRoot: string
  readonly cacheRoot: string
  readonly home?: string
  readonly mayDownload?: () => void | Promise<void>
  readonly signal?: AbortSignal
  readonly fetchImpl?: typeof fetch
}

export async function resolveBinary(input: ResolveInput): Promise<BinaryInfo> {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const arch = input.arch ?? process.arch
  const home = input.home ?? homedir()
  const verify = input.verify !== false
  const key = platformKey(platform, arch)
  const label = platformLabel(platform, arch)
  const pin = readBakuPin(input.packageRoot)
  const target = key === undefined ? undefined : pin?.targets[key]
  const supported = key !== undefined && target !== undefined

  if (input.optionPath !== undefined) {
    const chosen = resolve(input.optionPath)
    if (!existsSync(chosen)) {
      throw bakuError("BINARY_MISSING", `the configured ba binary at ${chosen} does not exist.`, 'Fix the "path" option, or remove it to use the pinned release.')
    }
    checkExecutable(realpathSync(chosen), platform)
    const matched = verify && pinMatch(chosen, target)
    return {
      path: chosen,
      version: matched ? pin!.version : null,
      source: "option",
      verified: matched,
      platform: label,
      supported,
      tested: matched,
      ...(matched && target ? { pinnedBaSha256: target.executables.ba.sha256, pinnedDaemonSha256: target.executables["ba-daemon"].sha256 } : {}),
    }
  }

  const fromEnv = env.BAKU_BIN
  if (fromEnv !== undefined && fromEnv !== "") {
    const chosen = resolve(fromEnv)
    if (!existsSync(chosen)) {
      throw bakuError("BINARY_MISSING", `BAKU_BIN points at ${chosen}, which does not exist.`, "Unset BAKU_BIN or point it at an existing ba executable.")
    }
    checkExecutable(realpathSync(chosen), platform)
    const matched = verify && pinMatch(chosen, target)
    return {
      path: chosen,
      version: matched ? pin!.version : null,
      source: "environment",
      verified: matched,
      platform: label,
      supported,
      tested: matched,
      ...(matched && target ? { pinnedBaSha256: target.executables.ba.sha256, pinnedDaemonSha256: target.executables["ba-daemon"].sha256 } : {}),
    }
  }

  if (key === undefined || pin === undefined || target === undefined) {
    throw bakuError("UNSUPPORTED_PLATFORM", `there is no pinned Baku build for ${label}.`, 'Set the "path" option to a local ba executable.')
  }

  const cachedRoot = installRootFor(input.cacheRoot, pin.version, key, target.rootDir)
  if (existsSync(cachedRoot)) {
    const checked = verifyTargetDir(cachedRoot, target)
    if (checked.ok) {
      return {
        path: checkExecutable(checked.baPath, platform),
        version: pin.version,
        source: "package",
        verified: true,
        platform: label,
        supported: true,
        tested: true,
        pinnedBaSha256: target.executables.ba.sha256,
        pinnedDaemonSha256: target.executables["ba-daemon"].sha256,
      }
    }
    if (verify) {
      throw bakuError("BINARY_UNVERIFIED", `the cached Baku installation is invalid (${checked.reason}).`, "Run /baku-install to reinstall it cleanly.")
    }
    const fallbackBa = join(cachedRoot, target.executables.ba.relPath)
    if (existsSync(fallbackBa)) {
      return {
        path: fallbackBa,
        version: pin.version,
        source: "package",
        verified: false,
        platform: label,
        supported: true,
        tested: true,
      }
    }
  }

  const userInstalled = existingUserBaku(env, home, target, platform)
  if (userInstalled !== undefined) {
    return {
      path: userInstalled,
      version: pin.version,
      source: "package",
      verified: true,
      platform: label,
      supported: true,
      tested: true,
      pinnedBaSha256: target.executables.ba.sha256,
      pinnedDaemonSha256: target.executables["ba-daemon"].sha256,
    }
  }

  if (input.mayDownload === undefined) {
    throw bakuError("BINARY_MISSING", `Baku ${pin.version} is not installed for ${label}.`, "Run /baku-install, then restart OpenCode.")
  }
  await input.mayDownload()
  const installed = await installBaku({
    pin,
    key,
    cacheRoot: input.cacheRoot,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  })
  return {
    path: checkExecutable(installed.baPath, platform),
    version: pin.version,
    source: "package",
    verified: true,
    platform: label,
    supported: true,
    tested: true,
    pinnedBaSha256: target.executables.ba.sha256,
    pinnedDaemonSha256: target.executables["ba-daemon"].sha256,
  }
}

function runCli(bin: string, args: readonly string[], env: Readonly<Record<string, string | undefined>>, timeoutMs = 5_000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(bin, [...args], { env: { ...process.env, ...env }, timeout: timeoutMs }, (error, stdout, stderr) => {
      done({ ok: error === null, stdout: stdout.trim(), stderr: stderr.trim() })
    })
  })
}

export function parseBakuVersion(output: string): string | null {
  const match = /\bba\s+(\d+\.\d+\.\d+)\b/.exec(output) ?? /\b(\d+\.\d+\.\d+)\b/.exec(output)
  return match?.[1] ?? null
}

export async function probeVersion(bin: string, env: Readonly<Record<string, string | undefined>> = {}, timeoutMs = 5_000): Promise<BakuProbe> {
  const res = await runCli(bin, ["--version"], env, timeoutMs)
  if (!res.ok) return { version: null, tested: false }
  const version = parseBakuVersion(res.stdout)
  return { version, tested: version === PINNED_VERSION }
}

export async function readLiveStatus(
  bin: string,
  session: string,
  runtimeDir?: string,
  timeoutMs = 5_000,
): Promise<BakuLiveStatus> {
  const env: Record<string, string> = runtimeDir ? { BAKU_RUNTIME_DIR: runtimeDir } : {}
  const listRes = await runCli(bin, ["daemon", "list"], env, timeoutMs)
  let daemons: { sessionId: string; pid?: number; idleSeconds?: number }[] = []
  let listBlenderVersion: string | null = null
  let listGpu: BakuGpuInfo | null = null
  let hasRunning = false
  if (listRes.ok && listRes.stdout) {
    try {
      const parsed = JSON.parse(listRes.stdout) as { sessions?: unknown[] }
      if (Array.isArray(parsed.sessions)) {
        const entries = parsed.sessions.filter((entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null)
        daemons = entries.map((entry) => ({
          sessionId: String(entry.session_id ?? entry.session ?? "unknown"),
          ...(typeof entry.pid === "number" ? { pid: entry.pid } : {}),
          ...(typeof entry.idle_seconds === "number" ? { idleSeconds: entry.idle_seconds } : {}),
        }))
        hasRunning = entries.some((entry) => entry.running === true || entry.running === undefined)
        const first = entries.find((entry) => entry.running === true) ?? entries[0]
        if (first) {
          if (typeof first.blender_version === "string") listBlenderVersion = first.blender_version
          if (typeof first.gpu === "object" && first.gpu !== null) {
            const g = first.gpu as Record<string, unknown>
            listGpu = {
              enabled: g.enabled === true,
              backend: typeof g.backend === "string" ? g.backend : null,
              cyclesDevice: typeof g.cycles_device === "string" ? g.cycles_device : null,
              reason: typeof g.reason === "string" ? g.reason : null,
            }
          }
        }
      }
    } catch {
      return { daemons: [], sessionRunning: false, blenderVersion: null, gpu: null, reason: "could not parse ba daemon list" }
    }
  } else if (!listRes.ok) {
    return { daemons: [], sessionRunning: false, blenderVersion: null, gpu: null, reason: listRes.stderr || "ba daemon list failed" }
  }

  const pingRes = await runCli(bin, ["--session", session, "--no-start", "session.ping"], env, timeoutMs)
  if (pingRes.ok && pingRes.stdout) {
    try {
      const ping = JSON.parse(pingRes.stdout) as {
        blender_version?: unknown
        gpu?: { enabled?: unknown; backend?: unknown; cycles_device?: unknown; reason?: unknown }
      }
      return {
        daemons,
        sessionRunning: true,
        blenderVersion: typeof ping.blender_version === "string" ? ping.blender_version : listBlenderVersion,
        gpu: ping.gpu
          ? {
              enabled: ping.gpu.enabled === true,
              backend: typeof ping.gpu.backend === "string" ? ping.gpu.backend : null,
              cyclesDevice: typeof ping.gpu.cycles_device === "string" ? ping.gpu.cycles_device : null,
              reason: typeof ping.gpu.reason === "string" ? ping.gpu.reason : null,
            }
          : listGpu,
      }
    } catch {
      return { daemons, sessionRunning: hasRunning, blenderVersion: listBlenderVersion, gpu: listGpu, reason: "could not parse session.ping" }
    }
  }
  return { daemons, sessionRunning: hasRunning, blenderVersion: listBlenderVersion, gpu: listGpu }
}

export async function stopAllDaemons(bin: string, runtimeDir?: string, timeoutMs = 10_000): Promise<{ ok: boolean; output: string }> {
  const env: Record<string, string> = runtimeDir ? { BAKU_RUNTIME_DIR: runtimeDir } : {}
  const res = await runCli(bin, ["daemon", "stop", "--all"], env, timeoutMs)
  return { ok: res.ok, output: res.stdout || res.stderr }
}
