import { describe, expect, test } from "vitest"
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { devNull, tmpdir } from "node:os"
import { join } from "node:path"
import { resolveScriptRuntime } from "../../src/provider/runtime.js"
import { registerServer, resolveRuntimeDir, resolveServerEntry, serverCommand, serverEnvironment, type ServerSource } from "../../src/provider/server.js"

describe("MCP server registration", () => {
  test("builds verifying wrapper command and environment", () => {
    const cmd = serverCommand(
      {
        path: "/cache/bin/ba",
        version: "0.7.5",
        source: "package",
        verified: true,
        platform: "linux-x64",
        supported: true,
        tested: true,
        pinnedBaSha256: "a".repeat(64),
        pinnedDaemonSha256: "b".repeat(64),
      },
      { session: "shot1", noOutputSchema: true },
    )
    expect(cmd.at(-5)).toBe("/cache/bin/ba")
    expect(cmd.slice(-4)).toEqual(["mcp", "--session", "shot1", "--no-output-schema"])
    expect(cmd).toContain("--pinned")
    expect(serverEnvironment({ runtimeDir: "/tmp/rt" })).toEqual({ BAKU_RUNTIME_DIR: "/tmp/rt" })
    expect(serverEnvironment({})).toEqual({})
  })

  test("falls back to a short runtimeDir when HOME exceeds Unix socket path limits", () => {
    expect(resolveRuntimeDir("/custom/rt", {}, "/very/long/".repeat(12), "linux", 1000)).toBe("/custom/rt")
    expect(resolveRuntimeDir(undefined, { BAKU_RUNTIME_DIR: "/env/rt" }, "/very/long/".repeat(12), "linux", 1000)).toBeUndefined()
    expect(resolveRuntimeDir(undefined, {}, "/home/example", "linux", 1000)).toBeUndefined()
    expect(resolveRuntimeDir(undefined, {}, "/very/long/".repeat(12), "win32", 1000)).toBeUndefined()

    const shortDir = resolveRuntimeDir(undefined, {}, "/tmp/synthetic-evals-run-scripted-commit/runs/commit-psychoscript-render.t1/home", "linux", 1000)
    expect(shortDir).toMatch(/^\/tmp\/baku-[a-f0-9]{12}$/)
    expect(Buffer.byteLength(`${shortDir}/s/0123456789abcdef.sock`)).toBeLessThan(96)
  })

  test("registers when absent, adopts existing ba mcp, and flags non-ba conflicts", async () => {
    const store = new Map<string, { type: "local" | "remote"; command?: string[]; environment?: Record<string, string> }>()
    const editor = {
      get: (k: string) => store.get(k) as never,
      set: (k: string, v: unknown) => {
        store.set(k, v as never)
      },
      update: (k: string, fn: (c: Record<string, unknown>) => void) => {
        const cur = store.get(k) as Record<string, unknown>
        if (cur) fn(cur)
      },
    }
    const mcp = {
      transform: (cb: (e: typeof editor) => void) => {
        cb(editor)
        return Promise.resolve({ dispose: async () => undefined })
      },
    }

    let recorded: ServerSource | undefined
    await registerServer(mcp as never, { command: ["/pkg/bin/mcp.mjs", "/bin/ba", "mcp"], environment: {} }, (s) => {
      recorded = s
    })
    expect(recorded?.type).toBe("plugin")

    store.set("baku", { type: "local", command: ["/usr/local/bin/ba", "mcp", "--session", "x"], environment: { FOO: "1" } })
    await registerServer(mcp as never, { command: ["/pkg/bin/mcp.mjs", "/bin/ba", "mcp"], environment: { BAKU_RUNTIME_DIR: "/rt" } }, (s) => {
      recorded = s
    })
    expect(recorded?.type).toBe("adopted")
    expect(store.get("baku")?.environment).toEqual({ FOO: "1", BAKU_RUNTIME_DIR: "/rt" })

    store.set("baku", { type: "local", command: ["node", "other-server.js"] })
    await registerServer(mcp as never, { command: ["/pkg/bin/mcp.mjs", "/bin/ba", "mcp"], environment: {} }, (s) => {
      recorded = s
    })
    expect(recorded?.type).toBe("conflict")
  })

  test("selects PATH node when usable, falls back to execPath, and refuses when neither works", () => {
    const bunFlags = [`--config=${devNull}`, "--no-env-file", "--no-install"]
    const noPathNode = () => ({ status: null, stdout: "" })

    // Usable node on PATH keeps the command unchanged.
    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", ["/bin/ba", "mcp"], {
        probe: (cmd) => (cmd === "node" ? { status: 0, stdout: "22.12.0\n" } : { status: 1, stdout: "" }),
      }),
    ).toEqual({ command: ["/pkg/bin/mcp.mjs", "/bin/ba", "mcp"], environment: {} })

    // Old node on PATH falls back to execPath.
    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", ["/bin/ba", "mcp"], {
        execPath: "/opt/node/bin/node",
        probe: (cmd) => (cmd === "node" ? { status: 0, stdout: "16.20.0\n" } : { status: 1, stdout: "" }),
      }),
    ).toEqual({ command: ["/opt/node/bin/node", "/pkg/bin/mcp.mjs", "/bin/ba", "mcp"], environment: {} })

    // Bun execPath passes config and env isolation flags without BUN_BE_BUN.
    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", ["/bin/ba", "mcp"], {
        execPath: "/opt/bun/bin/bun",
        probe: noPathNode,
      }),
    ).toEqual({ command: ["/opt/bun/bin/bun", ...bunFlags, "/pkg/bin/mcp.mjs", "/bin/ba", "mcp"], environment: {} })

    // OpenCode execPath passes isolation flags and BUN_BE_BUN: "1".
    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", ["/bin/ba", "mcp"], {
        execPath: "/Applications/OpenCode.app/Contents/MacOS/opencode",
        probe: noPathNode,
      }),
    ).toEqual({
      command: ["/Applications/OpenCode.app/Contents/MacOS/opencode", ...bunFlags, "/pkg/bin/mcp.mjs", "/bin/ba", "mcp"],
      environment: { BUN_BE_BUN: "1" },
    })

    // After an update in place the new program at the same path is used.
    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", [], { execPath: "/usr/local/bin/opencode (deleted)", probe: noPathNode })?.command[0],
    ).toBe("/usr/local/bin/opencode")

    // Unusable execPath returns undefined.
    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", ["/bin/ba", "mcp"], {
        execPath: "/usr/bin/false",
        probe: noPathNode,
      }),
    ).toBeUndefined()

    // resolveServerEntry merges runtime environment with BAKU_RUNTIME_DIR.
    const entry = resolveServerEntry(
      {
        path: "/cache/bin/ba",
        version: "0.7.5",
        source: "package",
        verified: true,
        platform: "linux-x64",
        supported: true,
        tested: true,
      },
      { session: "main", noOutputSchema: false, runtimeDir: "/tmp/rt" },
      { execPath: "/usr/local/bin/opencode", probe: noPathNode },
    )
    expect(entry?.environment).toEqual({ BAKU_RUNTIME_DIR: "/tmp/rt", BUN_BE_BUN: "1" })
    expect(entry?.command.slice(0, 4)).toEqual(["/usr/local/bin/opencode", ...bunFlags])
  })

  test.skipIf(process.platform === "win32")("a node that hangs does not hold OpenCode, and a project's node is not probed", () => {
    const dir = mkdtempSync(join(tmpdir(), "baku-shim-"))
    const cwd = process.cwd()
    try {
      writeFileSync(join(dir, "node"), `#!/bin/sh\ntouch "${join(dir, "ran")}"\ntrap "" TERM\nfor i in 1 2 3 4 5 6 7 8; do sleep 1; done\n`)
      chmodSync(join(dir, "node"), 0o755)
      const started = Date.now()
      expect(resolveScriptRuntime("/s.mjs", [], { env: { PATH: `${dir}:/usr/bin:/bin` }, execPath: "/x/opencode" })?.command[0]).toBe("/x/opencode")
      expect(Date.now() - started).toBeLessThan(4_000)
      rmSync(join(dir, "ran"))
      process.chdir(dir)
      resolveScriptRuntime("/s.mjs", [], { env: { PATH: ".:/nonexistent" }, execPath: "/x/opencode" })
      expect(existsSync(join(dir, "ran"))).toBe(false)
    } finally {
      process.chdir(cwd)
      rmSync(dir, { recursive: true, force: true })
    }
  }, 10_000)
})
