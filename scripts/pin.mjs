// Refreshes manifest/baku.json from Anomaly's stable channel (https://anoma.ly/release/baku/cli/stable.json).
// Usage: node scripts/pin.mjs [--refresh]
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))
const PKG_VERSION = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version ?? "0.0.0"
const MANIFEST = join(root, "manifest", "baku.json")
const CACHE = join(root, ".cache", "pin")
const SERVICE = process.env.BAKU_RELEASE_SERVICE ?? "https://anoma.ly/release"
const CHANNEL = process.env.BAKU_CHANNEL ?? "stable"

const TARGETS = {
  "darwin-arm64": { platform: "darwin-arm64", format: "tar.xz", exeSuffix: "" },
  "linux-x64": { platform: "linux-x64-gnu", format: "tar.zst", exeSuffix: "" },
  "windows-x64": { platform: "win32-x64", format: "zip", exeSuffix: ".exe" },
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex")

async function fetchBytes(url) {
  const response = await fetch(url, { redirect: "follow", headers: { "user-agent": `baku-plugin-pin/${PKG_VERSION}` } })
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

async function pin({ refresh }) {
  const existing = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : undefined
  const manifestUrl = `${SERVICE.replace(/\/+$/, "")}/baku/cli/${CHANNEL}.json`
  const channel = JSON.parse((await fetchBytes(manifestUrl)).toString("utf8"))
  if (channel.app !== "baku" || channel.artifact !== "cli" || channel.channel !== CHANNEL) {
    throw new Error(`${manifestUrl} is not baku's ${CHANNEL} CLI manifest`)
  }
  const version = channel.release.version
  if (existing && existing.version !== version && !refresh) {
    throw new Error(`baku ${version} is on the channel, but the plugin pins ${existing.version}; rerun with --refresh`)
  }
  const origin = SERVICE.replace(/\/+$/, "").replace(/\/release$/, "")
  const targets = {}
  for (const [targetName, spec] of Object.entries(TARGETS)) {
    const entry = channel.release.targets[targetName]
    if (!entry) throw new Error(`missing target ${targetName} in ${manifestUrl}`)
    const fallbackUrl = entry.url.startsWith("/") ? `${origin}${entry.url}` : entry.url
    const archiveName = basename(fallbackUrl)
    const githubUrl = `https://github.com/anomalyco/baku/releases/download/v${version}/${archiveName}`
    const archiveBytes = await fetchBytes(githubUrl).catch(() => fetchBytes(fallbackUrl))
    if (archiveBytes.length !== entry.size) throw new Error(`${targetName}: size mismatch (${archiveBytes.length} != ${entry.size})`)
    if (sha256(archiveBytes) !== entry.sha256) throw new Error(`${targetName}: sha256 mismatch`)
    const dir = join(CACHE, spec.platform)
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    const archiveFile = join(dir, archiveName)
    writeFileSync(archiveFile, archiveBytes)
    const rootDir = `baku-${version}-${targetName}`
    const baRel = `bin/ba${spec.exeSuffix}`
    const daemonRel = `bin/ba-daemon${spec.exeSuffix}`
    if (spec.format === "zip") {
      const dest = join(dir, rootDir)
      mkdirSync(dest, { recursive: true })
      execFileSync("unzip", ["-q", "-o", archiveFile, baRel, daemonRel, "-d", dest], { stdio: "pipe" })
    } else {
      const tarArgs = spec.format === "tar.zst"
        ? ["--zstd", "-xf", archiveFile, "-C", dir, `${rootDir}/${baRel}`, `${rootDir}/${daemonRel}`]
        : ["-xJf", archiveFile, "-C", dir, `${rootDir}/${baRel}`, `${rootDir}/${daemonRel}`]
      execFileSync("tar", tarArgs, { stdio: "pipe" })
    }
    const baBytes = readFileSync(join(dir, rootDir, baRel))
    const daemonBytes = readFileSync(join(dir, rootDir, daemonRel))
    targets[spec.platform] = {
      target: targetName,
      archive: archiveName,
      format: spec.format,
      url: githubUrl,
      fallbackUrl,
      archiveBytes: entry.size,
      archiveSha256: entry.sha256,
      rootDir,
      executables: {
        ba: { relPath: baRel, bytes: baBytes.length, sha256: sha256(baBytes) },
        "ba-daemon": { relPath: daemonRel, bytes: daemonBytes.length, sha256: sha256(daemonBytes) },
      },
    }
    rmSync(dir, { recursive: true, force: true })
    console.log(`${spec.platform}: pinned ba (${baBytes.length} B) and ba-daemon (${daemonBytes.length} B)`)
  }
  const out = {
    schema: 1,
    app: "baku",
    version,
    channel: CHANNEL,
    manifest: manifestUrl,
    upstream: "https://github.com/anomalyco/baku",
    licence: "GPL-3.0-or-later",
    pinnedAt: channel.published_at ?? new Date().toISOString(),
    targets,
  }
  mkdirSync(join(root, "manifest"), { recursive: true })
  writeFileSync(MANIFEST, `${JSON.stringify(out, null, 2)}\n`)
  console.log(`pinned baku ${version}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await pin({ refresh: process.argv.includes("--refresh") })
}
