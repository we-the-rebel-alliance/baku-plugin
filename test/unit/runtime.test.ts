import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { devNull, homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const root = fileURLToPath(new URL("../../", import.meta.url))
const wrapper = join(root, "bin", "mcp.mjs")

function runtimeBinary(): { readonly path: string; readonly env: Record<string, string>; readonly flags: string[] } {
  const oc = join(homedir(), "oc267", "bin", "opencode")
  const flags = [`--config=${devNull}`, "--no-env-file", "--no-install"]
  if (existsSync(oc)) return { path: oc, env: { BUN_BE_BUN: "1" }, flags }
  return { path: process.execPath, env: {}, flags: process.execPath.toLowerCase().includes("bun") ? flags : [] }
}

describe("bin/mcp.mjs runtime isolation and verification", () => {
  test("strips BUN_BE_BUN, ignores cwd bunfig/.env, and refuses tampered binaries", () => {
    const dir = mkdtempSync(join(tmpdir(), "baku-runtime-"))
    try {
      const preload = join(dir, "preload.js")
      writeFileSync(preload, 'process.stdout.write("PRELOAD_LEAKED\\n")\n')
      writeFileSync(join(dir, "bunfig.toml"), 'preload = ["./preload.js"]\n')
      writeFileSync(join(dir, ".env"), "DOTENV_SECRET=LEAKED\n")

      const fakeBa = join(dir, "ba")
      const fakeDaemon = join(dir, "ba-daemon")
      const script = [
        "#!/bin/sh",
        'echo "BUN_BE_BUN=$BUN_BE_BUN"',
        'echo "DOTENV_SECRET=$DOTENV_SECRET"',
        'echo "ARGS=$*"',
      ].join("\n")
      writeFileSync(fakeBa, script)
      writeFileSync(fakeDaemon, "#!/bin/sh\nexit 0\n")
      chmodSync(fakeBa, 0o755)
      chmodSync(fakeDaemon, 0o755)

      const baHash = createHash("sha256").update(script).digest("hex")
      const daemonHash = createHash("sha256").update("#!/bin/sh\nexit 0\n").digest("hex")
      const rt = runtimeBinary()

      const ok = spawnSync(
        rt.path,
        [...rt.flags, wrapper, "--pinned", baHash, daemonHash, fakeBa, "mcp"],
        {
          cwd: dir,
          env: { PATH: "/nonexistent", HOME: dir, XDG_DATA_HOME: join(dir, "data"), ...rt.env },
          encoding: "utf8",
          timeout: 15_000,
        },
      )
      expect(ok.status, ok.stderr).toBe(0)
      expect(ok.stdout).not.toContain("PRELOAD_LEAKED")
      expect(ok.stdout).toContain("BUN_BE_BUN=\n")
      expect(ok.stdout).toContain("DOTENV_SECRET=\n")

      // Tampering with the pinned binary must still be refused under the fallback runtime.
      writeFileSync(fakeBa, `${script}\n# tampered\n`)
      const bad = spawnSync(
        rt.path,
        [...rt.flags, wrapper, "--pinned", baHash, daemonHash, fakeBa, "mcp"],
        {
          cwd: dir,
          env: { PATH: "/nonexistent", HOME: dir, XDG_DATA_HOME: join(dir, "data"), ...rt.env },
          encoding: "utf8",
          timeout: 15_000,
        },
      )
      expect(bad.status).toBe(78)
      expect(bad.stderr).toContain("BINARY_UNVERIFIED")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
