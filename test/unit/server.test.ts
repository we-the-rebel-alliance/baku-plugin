import { describe, expect, test } from "vitest"
import { registerServer, serverCommand, serverEnvironment, type ServerSource } from "../../src/provider/server.js"

describe("MCP server registration", () => {
  test("builds verifying wrapper command and environment", () => {
    const cmd = serverCommand(
      {
        path: "/cache/bin/ba",
        version: "0.5.1",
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
})
