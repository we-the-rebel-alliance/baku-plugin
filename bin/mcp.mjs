#!/usr/bin/env node
// The MCP entry OpenCode runs. When the plugin passes `--pinned <baSha256> <daemonSha256>`, it re-verifies both
// `ba` and its sibling `ba-daemon` at every spawn before running `ba mcp`.
//
//   bin/mcp.mjs [--pinned <baSha256> <daemonSha256>] <baPath> mcp [--session <name>] [--no-output-schema]
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"

function fail(code, message) {
  process.stderr.write(`${code}: ${message} Next step: Run /baku-install, or restart OpenCode.\n`)
  process.exit(78)
}

const argv = process.argv.slice(2)
let pinnedBa
let pinnedDaemon
if (argv[0] === "--pinned") {
  pinnedBa = argv[1]
  pinnedDaemon = argv[2]
  if (!/^[a-f0-9]{64}$/.test(pinnedBa ?? "") || !/^[a-f0-9]{64}$/.test(pinnedDaemon ?? "")) {
    fail("BINARY_UNVERIFIED", "the pinned SHA-256 values are malformed.")
  }
  argv.splice(0, 3)
}

const [binaryArg, ...args] = argv
if (!binaryArg) fail("BINARY_MISSING", "bin/mcp.mjs requires the ba binary path.")

const binary = resolve(binaryArg)
if (!existsSync(binary)) fail("BINARY_MISSING", `the ba binary at ${binary} does not exist.`)

function verifyFile(filePath, expectedSha256, label) {
  if (!existsSync(filePath)) fail("BINARY_UNVERIFIED", `the ${label} binary beside ba is missing.`)
  const stat = statSync(filePath, { bigint: true })
  const key = {
    dev: stat.dev.toString(),
    ino: stat.ino.toString(),
    size: stat.size.toString(),
    mtimeNs: stat.mtimeNs.toString(),
    ctimeNs: stat.ctimeNs.toString(),
  }
  const cacheFile = join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "baku-plugin", "cache", "binary-integrity.json")
  const cached = (() => {
    try {
      const all = JSON.parse(readFileSync(cacheFile, "utf8"))
      const entry = all[filePath]
      return entry && entry.sha256 === expectedSha256 && Object.keys(key).every((k) => entry[k] === key[k]) ? entry : undefined
    } catch {
      return undefined
    }
  })()
  if (cached !== undefined) return
  const digest = createHash("sha256").update(readFileSync(filePath)).digest("hex")
  if (digest !== expectedSha256) fail("BINARY_UNVERIFIED", `the ${label} binary does not match its pinned SHA-256.`)
  try {
    mkdirSync(dirname(cacheFile), { recursive: true, mode: 0o700 })
    const all = (() => {
      try {
        return JSON.parse(readFileSync(cacheFile, "utf8"))
      } catch {
        return {}
      }
    })()
    all[filePath] = { ...key, sha256: digest }
    const temporary = `${cacheFile}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 })
    renameSync(temporary, cacheFile)
  } catch {
    // A cache write failure only causes a re-hash on the next spawn.
  }
}

if (pinnedBa !== undefined && pinnedDaemon !== undefined) {
  const daemonName = basename(binary).toLowerCase().endsWith(".exe") ? "ba-daemon.exe" : "ba-daemon"
  verifyFile(binary, pinnedBa, "ba")
  verifyFile(join(dirname(binary), daemonName), pinnedDaemon, "ba-daemon")
}

const childEnv = { ...process.env }
delete childEnv.BUN_BE_BUN

const child = spawn(binary, args.length ? args : ["mcp"], {
  stdio: "inherit",
  env: childEnv,
})
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => {
    if (child.exitCode === null) child.kill(signal)
  })
}
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
child.on("error", (error) => {
  fail("BINARY_MISSING", `the ba binary could not start (${error.message}).`)
})
