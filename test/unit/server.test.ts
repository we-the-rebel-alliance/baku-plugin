import { describe, expect, test } from "vitest"
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { devNull, tmpdir } from "node:os"
import { join } from "node:path"
import { resolveScriptRuntime } from "../../src/provider/runtime.js"
import { registerServer, resolveRuntimeDir, resolveServerEntry, serverCommand, serverEnvironment, type ServerSource } from "../../src/provider/server.js"
import bakuPlugin from "../../src/index.js"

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

  test("plugin setup passes the configured session option to the registered MCP start command and report handler", async () => {
    const dir = mkdtempSync(join(tmpdir(), "baku-session-"))
    const fakeBa = join(dir, "ba")
    const argvLog = join(dir, "argv.log")
    const sessionName = "example-shot-42"
    const blenderVersion = "4.2.0"
    writeFileSync(
      fakeBa,
      [
        "#!/bin/sh",
        `printf '%s\\n' "$*" >> "${argvLog}"`,
        'if [ "$1" = "--version" ]; then echo "ba 0.7.5"; exit 0; fi',
        'if [ "$1" = "daemon" ] && [ "$2" = "list" ]; then echo \'{"sessions":[]}\'; exit 0; fi',
        `if [ "$1" = "--session" ] && [ "$2" = "${sessionName}" ] && [ "$3" = "--no-start" ] && [ "$4" = "session.ping" ]; then`,
        `  echo '{"blender_version":"${blenderVersion}","gpu":null}'`,
        "  exit 0",
        "fi",
        'echo "unexpected args: $*" >&2',
        "exit 1",
        "",
      ].join("\n"),
    )
    chmodSync(fakeBa, 0o755)
    try {
      const registeredServers = new Map<string, { type: string; command?: string[]; environment?: Record<string, string> }>()
      const disposable = () => Promise.resolve({ dispose: async () => undefined })
      let capturedHandlers: Record<string, { run: (input: unknown, call: unknown) => Promise<unknown> }> | undefined
      const ctx = {
        app: { version: "2.6.7" },
        options: { session: sessionName, path: fakeBa, verifyBinary: false },
        mcp: {
          transform: (cb: (e: unknown) => void) => {
            cb({
              get: (k: string) => registeredServers.get(k),
              set: (k: string, v: { type: string; command?: string[]; environment?: Record<string, string> }) => {
                registeredServers.set(k, v)
              },
              update: (k: string, fn: (c: Record<string, unknown>) => void) => {
                const cur = registeredServers.get(k) as Record<string, unknown> | undefined
                if (cur) fn(cur)
              },
            })
            return disposable()
          },
          list: async () => ({ data: [{ name: "baku", status: { status: "connected" } }] }),
        },
        tool: {
          list: async () => [],
          register: disposable,
          transform: disposable,
        },
        skill: { transform: disposable },
        command: { transform: disposable },
        agent: { list: async () => ({ data: [] }), transform: disposable, get: async () => undefined },
        session: { synthetic: async () => undefined, get: async () => undefined },
        rpc: { register: disposable },
        permission: { transform: disposable, assert: async () => undefined, hook: disposable },
      }
      const fakeRegister = async (_ctx: unknown, _manifest: unknown, handlers: typeof capturedHandlers) => {
        capturedHandlers = handlers
        return { dispose: async () => undefined }
      }
      const dispose = await (bakuPlugin.setup as (ctx: unknown, reg: unknown) => Promise<() => Promise<void>>)(ctx, fakeRegister)
      try {
        const entry = registeredServers.get("baku")
        expect(entry?.type).toBe("local")
        const command = entry?.command ?? []
        const sessionFlag = command.indexOf("--session")
        expect(sessionFlag).toBeGreaterThan(-1)
        expect(command[sessionFlag + 1]).toBe(sessionName)
        expect(command.slice(sessionFlag - 1, sessionFlag + 2)).toEqual(["mcp", "--session", sessionName])

        const report = (await capturedHandlers?.report?.run(
          {},
          { unguardedAgents: async () => ({ ok: true as const, agents: [] }) },
        )) as { state?: string; binary?: { path?: string }; blenderVersion?: string | null }
        expect(report.state).toBe("connected")
        expect(report.binary?.path).toBe(fakeBa)
        expect(report.blenderVersion).toBe(blenderVersion)
        const recordedArgv = readFileSync(argvLog, "utf8").trim().split("\n")
        expect(recordedArgv).toEqual(["--version", "daemon list", `--session ${sessionName} --no-start session.ping`])
      } finally {
        await dispose()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
