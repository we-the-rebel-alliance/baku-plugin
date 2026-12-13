import { execFileSync, spawnSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { createWriteStream, existsSync, lstatSync, readFileSync, statSync } from "node:fs"
import { chmod, mkdir, rename, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { bakuError } from "../constants.js"
import { VERSION } from "../version.js"

type PlatformKey = "darwin-arm64" | "linux-x64-gnu" | "win32-x64"

interface ExecutablePin {
  readonly relPath: string
  readonly bytes: number
  readonly sha256: string
}

export interface TargetPin {
  readonly target: string
  readonly archive: string
  readonly format: "tar.xz" | "tar.zst" | "zip"
  readonly url: string
  readonly fallbackUrl?: string
  readonly archiveBytes: number
  readonly archiveSha256: string
  readonly rootDir: string
  readonly executables: {
    readonly ba: ExecutablePin
    readonly "ba-daemon": ExecutablePin
  }
}

interface BakuPin {
  readonly schema: 1
  readonly app: "baku"
  readonly version: string
  readonly channel: string
  readonly manifest: string
  readonly upstream: string
  readonly licence: string
  readonly pinnedAt: string
  readonly targets: Readonly<Partial<Record<PlatformKey, TargetPin>>>
}

const HEX64 = /^[a-f0-9]{64}$/
const ALLOWED_HOSTS = new Set(["github.com", "anoma.ly"])
const DEFAULT_STALL_MS = 120_000

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

export function platformKey(platform: string = process.platform, arch: string = process.arch): PlatformKey | undefined {
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64"
  if (platform === "linux" && arch === "x64") return "linux-x64-gnu"
  if (platform === "win32" && arch === "x64") return "win32-x64"
  return undefined
}

export const platformLabel = (platform: string = process.platform, arch: string = process.arch) => `${platform}-${arch}`

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex")
}

function validUrl(value: unknown, field: string): string {
  if (typeof value !== "string") throw bakuError("INSTALL_FAILED", `the pin ${field} is not a URL.`, "Reinstall baku-plugin.")
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw bakuError("INSTALL_FAILED", `the pin ${field} is malformed.`, "Reinstall baku-plugin.")
  }
  if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw bakuError("INSTALL_FAILED", `the pin ${field} points outside anoma.ly and github.com.`, "Reinstall baku-plugin.")
  }
  return value
}

function parseExecutable(raw: unknown, label: string): ExecutablePin {
  if (!isRecord(raw)) throw bakuError("INSTALL_FAILED", `the pin ${label} entry is invalid.`, "Reinstall baku-plugin.")
  const { relPath, bytes, sha256 } = raw
  if (typeof relPath !== "string" || relPath === "" || relPath.startsWith("/") || relPath.includes("..")) {
    throw bakuError("INSTALL_FAILED", `the pin ${label}.relPath is invalid.`, "Reinstall baku-plugin.")
  }
  if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes <= 0) {
    throw bakuError("INSTALL_FAILED", `the pin ${label}.bytes is invalid.`, "Reinstall baku-plugin.")
  }
  if (typeof sha256 !== "string" || !HEX64.test(sha256)) {
    throw bakuError("INSTALL_FAILED", `the pin ${label}.sha256 is invalid.`, "Reinstall baku-plugin.")
  }
  return { relPath, bytes, sha256 }
}

export function parseBakuPin(raw: unknown): BakuPin {
  if (!isRecord(raw) || raw.schema !== 1 || raw.app !== "baku" || typeof raw.version !== "string" || !isRecord(raw.targets)) {
    throw bakuError("INSTALL_FAILED", "manifest/baku.json is invalid.", "Reinstall baku-plugin.")
  }
  const targets: Partial<Record<PlatformKey, TargetPin>> = {}
  for (const [key, value] of Object.entries(raw.targets)) {
    if (key !== "darwin-arm64" && key !== "linux-x64-gnu" && key !== "win32-x64") continue
    if (!isRecord(value)) throw bakuError("INSTALL_FAILED", `manifest/baku.json target ${key} is invalid.`, "Reinstall baku-plugin.")
    const { target, archive, format, url, fallbackUrl, archiveBytes, archiveSha256, rootDir, executables } = value
    if (typeof target !== "string" || typeof archive !== "string" || archive.includes("/") || typeof rootDir !== "string" || rootDir.includes("/")) {
      throw bakuError("INSTALL_FAILED", `manifest/baku.json target ${key} has bad names.`, "Reinstall baku-plugin.")
    }
    if (format !== "tar.xz" && format !== "tar.zst" && format !== "zip") {
      throw bakuError("INSTALL_FAILED", `manifest/baku.json target ${key} has unsupported format.`, "Reinstall baku-plugin.")
    }
    if (typeof archiveBytes !== "number" || !Number.isInteger(archiveBytes) || archiveBytes <= 0 || typeof archiveSha256 !== "string" || !HEX64.test(archiveSha256)) {
      throw bakuError("INSTALL_FAILED", `manifest/baku.json target ${key} has invalid digest metadata.`, "Reinstall baku-plugin.")
    }
    if (!isRecord(executables)) {
      throw bakuError("INSTALL_FAILED", `manifest/baku.json target ${key} lacks executables.`, "Reinstall baku-plugin.")
    }
    targets[key] = {
      target,
      archive,
      format,
      url: validUrl(url, `${key}.url`),
      ...(fallbackUrl !== undefined ? { fallbackUrl: validUrl(fallbackUrl, `${key}.fallbackUrl`) } : {}),
      archiveBytes,
      archiveSha256,
      rootDir,
      executables: {
        ba: parseExecutable(executables.ba, `${key}.ba`),
        "ba-daemon": parseExecutable(executables["ba-daemon"], `${key}.ba-daemon`),
      },
    }
  }
  return {
    schema: 1,
    app: "baku",
    version: raw.version,
    channel: typeof raw.channel === "string" ? raw.channel : "stable",
    manifest: typeof raw.manifest === "string" ? raw.manifest : "",
    upstream: typeof raw.upstream === "string" ? raw.upstream : "https://github.com/anomalyco/baku",
    licence: typeof raw.licence === "string" ? raw.licence : "GPL-3.0-or-later",
    pinnedAt: typeof raw.pinnedAt === "string" ? raw.pinnedAt : "",
    targets,
  }
}

export function readBakuPin(packageRoot: string): BakuPin | undefined {
  const path = join(packageRoot, "manifest", "baku.json")
  if (!existsSync(path)) return undefined
  return parseBakuPin(JSON.parse(readFileSync(path, "utf8")))
}

export function installRootFor(cacheRoot: string, version: string, key: PlatformKey, rootDir: string): string {
  return join(cacheRoot, "native", version, key, rootDir)
}

export function verifyTargetDir(dir: string, pin: TargetPin): { readonly ok: true; readonly baPath: string } | { readonly ok: false; readonly reason: string } {
  const baPath = join(dir, pin.executables.ba.relPath)
  const daemonPath = join(dir, pin.executables["ba-daemon"].relPath)
  for (const [label, filePath, expected] of [
    ["ba", baPath, pin.executables.ba],
    ["ba-daemon", daemonPath, pin.executables["ba-daemon"]],
  ] as const) {
    if (!existsSync(filePath)) return { ok: false, reason: `${label} is missing` }
    const stat = lstatSync(filePath)
    if (!stat.isFile() || stat.isSymbolicLink()) return { ok: false, reason: `${label} is not a regular file` }
    if (stat.size !== expected.bytes) return { ok: false, reason: `${label} size ${stat.size} does not match ${expected.bytes}` }
    const digest = sha256File(filePath)
    if (digest !== expected.sha256) return { ok: false, reason: `${label} SHA-256 does not match the pin` }
  }
  return { ok: true, baPath }
}

async function fetchToFile(
  url: string,
  dest: string,
  expectedBytes: number,
  expectedSha256: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<void> {
  await mkdir(dirname(dest), { recursive: true })
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener("abort", onAbort, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const bump = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => controller.abort(new Error("stalled")), DEFAULT_STALL_MS)
  }
  bump()
  try {
    const response = await fetchImpl(url, { redirect: "follow", signal: controller.signal, headers: { "user-agent": `baku-plugin/${VERSION}` } })
    if (!response.ok || response.body === null) {
      throw bakuError("INSTALL_FAILED", `downloading Baku failed with HTTP ${response.status}.`, "Retry /baku-install, or install ba manually.")
    }
    const hash = createHash("sha256")
    let received = 0
    const reader = response.body.getReader()
    const stream = new Readable({
      async read() {
        try {
          const { done, value } = await reader.read()
          bump()
          if (done) {
            this.push(null)
            return
          }
          received += value.byteLength
          hash.update(value)
          this.push(Buffer.from(value))
        } catch (error) {
          this.destroy(error instanceof Error ? error : new Error(String(error)))
        }
      },
    })
    await pipeline(stream, createWriteStream(dest, { mode: 0o600 }))
    if (received !== expectedBytes || hash.digest("hex") !== expectedSha256) {
      throw bakuError("BINARY_UNVERIFIED", "the downloaded Baku archive failed size or SHA-256 verification.", "Retry /baku-install.")
    }
  } catch (error) {
    await rm(dest, { force: true }).catch(() => undefined)
    if (error instanceof Error && "code" in error) throw error
    throw bakuError("INSTALL_FAILED", `downloading Baku failed (${error instanceof Error ? error.message : String(error)}).`, "Retry /baku-install, or install ba manually.")
  } finally {
    if (timer) clearTimeout(timer)
    signal?.removeEventListener("abort", onAbort)
  }
}

export function checkLinuxMissingLibs(daemonPath: string): readonly string[] {
  if (process.platform !== "linux") return []
  const result = spawnSync("ldd", [daemonPath], { encoding: "utf8" })
  if (result.status !== 0 || !result.stdout) return []
  const missing = new Set<string>()
  for (const line of result.stdout.split("\n")) {
    const match = /^\s*([^\s]+)\s+=>\s+not found\b/.exec(line)
    if (match?.[1]) missing.add(match[1])
  }
  return [...missing].sort()
}

export async function installBaku(options: {
  readonly pin: BakuPin
  readonly key: PlatformKey
  readonly cacheRoot: string
  readonly fetchImpl?: typeof fetch
  readonly signal?: AbortSignal
}): Promise<{ readonly baPath: string }> {
  const target = options.pin.targets[options.key]
  if (target === undefined) {
    throw bakuError("UNSUPPORTED_PLATFORM", `there is no pinned Baku build for ${options.key}.`, "Set the path option to your own ba binary.")
  }
  const destRoot = installRootFor(options.cacheRoot, options.pin.version, options.key, target.rootDir)
  if (existsSync(destRoot)) {
    const verified = verifyTargetDir(destRoot, target)
    if (verified.ok) return { baPath: verified.baPath }
  }
  if (target.format === "tar.zst") {
    const zstd = spawnSync("zstd", ["--version"], { stdio: "ignore" })
    if (zstd.status !== 0) {
      throw bakuError("SYSTEM_LIBS_MISSING", "zstd is required to unpack Baku on Linux x64.", "Install zstd (apt install zstd), then run /baku-install.")
    }
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const stage = join(options.cacheRoot, "native", options.pin.version, options.key, `.stage-${randomUUID()}`)
  const archivePath = join(stage, target.archive)
  await mkdir(stage, { recursive: true })
  try {
    try {
      await fetchToFile(target.url, archivePath, target.archiveBytes, target.archiveSha256, fetchImpl, options.signal)
    } catch (firstError) {
      if (target.fallbackUrl === undefined) throw firstError
      await fetchToFile(target.fallbackUrl, archivePath, target.archiveBytes, target.archiveSha256, fetchImpl, options.signal)
    }
    const unpacked = join(stage, target.rootDir)
    if (target.format === "zip") {
      await mkdir(unpacked, { recursive: true })
      if (process.platform === "win32") {
        execFileSync("tar", ["-xf", archivePath, "-C", unpacked], { stdio: "pipe" })
      } else {
        execFileSync("unzip", ["-q", "-o", archivePath, "-d", unpacked], { stdio: "pipe" })
      }
    } else {
      const tarArgs = target.format === "tar.zst" ? ["--zstd", "-xf", archivePath, "-C", stage] : ["-xJf", archivePath, "-C", stage]
      execFileSync("tar", tarArgs, { stdio: "pipe" })
    }
    const verified = verifyTargetDir(unpacked, target)
    if (!verified.ok) {
      throw bakuError("BINARY_UNVERIFIED", `unpacked Baku failed verification (${verified.reason}).`, "Retry /baku-install.")
    }
    if (process.platform !== "win32") {
      await chmod(join(unpacked, target.executables.ba.relPath), 0o755)
      await chmod(join(unpacked, target.executables["ba-daemon"].relPath), 0o755)
    }
    const missingLibs = checkLinuxMissingLibs(join(unpacked, target.executables["ba-daemon"].relPath))
    if (missingLibs.length > 0) {
      throw bakuError(
        "SYSTEM_LIBS_MISSING",
        `Baku needs Linux client libraries this machine lacks: ${missingLibs.join(", ")}.`,
        "Install libx11-6 libxext6 libsm6 libice6 libgl1, then run /baku-install.",
      )
    }
    await rm(destRoot, { recursive: true, force: true })
    await mkdir(dirname(destRoot), { recursive: true })
    await rename(unpacked, destRoot)
    const finalBa = join(destRoot, target.executables.ba.relPath)
    if (statSync(finalBa).size !== target.executables.ba.bytes) {
      throw bakuError("BINARY_UNVERIFIED", "installed ba binary failed post-move check.", "Run /baku-install.")
    }
    return { baPath: finalBa }
  } finally {
    await rm(stage, { recursive: true, force: true }).catch(() => undefined)
  }
}
