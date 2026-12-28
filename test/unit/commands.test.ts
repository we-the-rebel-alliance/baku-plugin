import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { registerInstallCommand, renderDoctor } from "../../src/commands.js"
import type { BinaryInfo } from "../../src/provider/binary.js"
import { shortReason } from "../../src/redact.js"

describe("commands and redaction", () => {
  test("renderDoctor handles missing binary and live CPU/GPU states", () => {
    const missing = renderDoctor({
      live: { daemons: [], blenderVersion: null, gpu: null },
      version: null,
      missingLibs: [],
      problems: [],
    })
    expect(missing).toContain("/baku-install")

    const running = renderDoctor({
      binary: { path: "/bin/ba", version: "0.7.5", source: "package", verified: true, tested: true, supported: true, platform: "linux-x64" },
      live: {
        daemons: [{ sessionId: "main", pid: 42, idleSeconds: 1.2 }],
        blenderVersion: "5.3.0",
        gpu: { enabled: false, backend: "NONE", cyclesDevice: "CPU", reason: "no GPU" },
      },
      version: "0.7.5",
      missingLibs: ["libGL.so.1"],
      problems: [],
    })
    expect(running).toContain("session main (pid 42)")
    expect(running).toContain("missing libGL.so.1")
    expect(running).toContain("CPU Cycles")
  })

  test("registerInstallCommand updates provider binary, invokes onInstalled, and keeps success if onInstalled throws", async () => {
    const dir = mkdtempSync(join(tmpdir(), "baku-install-cmd-"))
    const fakeBa = join(dir, "ba")
    writeFileSync(fakeBa, '#!/bin/sh\necho "ba 0.7.5"\n')
    chmodSync(fakeBa, 0o755)
    const savedBakuBin = process.env.BAKU_BIN
    process.env.BAKU_BIN = fakeBa
    try {
      const runInstall = async (onInstalled: () => Promise<void>) => {
        const messages: string[] = []
        const recorded: BinaryInfo[] = []
        let execute: ((input: { sessionID: string }) => Promise<void>) | undefined
        const ctx = {
          command: {
            transform: async (fn: (editor: { add(cmd: { execute: typeof execute }): void }) => void) => {
              fn({
                add: (cmd) => {
                  execute = cmd.execute
                },
              })
              return { dispose: async () => undefined }
            },
          },
          session: {
            synthetic: async (input: { text: string }) => {
              messages.push(input.text)
            },
          },
          agent: { list: async () => ({ data: [] }) },
        }
        const provider = {
          options: { verifyBinary: false },
          binary: undefined,
          cacheRoot: join(dir, "cache"),
          runtimeDir: undefined,
          isAvailable: () => recorded.length > 0,
          setBinary: async (info: BinaryInfo) => {
            recorded.push(info)
          },
          report: async () => {
            throw new Error("unused")
          },
          live: async () => ({ daemons: [], blenderVersion: null, gpu: null }),
          problems: () => [],
          dispose: async () => undefined,
        }
        await registerInstallCommand(ctx as never, provider as never, onInstalled)
        expect(execute).toBeDefined()
        await execute!({ sessionID: "ses_test" })
        return { messages, recorded }
      }

      let activated = 0
      const ok = await runInstall(async () => {
        activated += 1
      })
      expect(ok.recorded).toHaveLength(1)
      expect(ok.recorded[0]?.path).toBe(fakeBa)
      expect(activated).toBe(1)
      expect(ok.messages).toEqual([`Baku 0.7.5 is installed and verified at ${fakeBa}. Restart OpenCode to connect the MCP server.`])

      const failedHook = await runInstall(async () => {
        throw new Error("skill transform unavailable")
      })
      expect(failedHook.recorded).toHaveLength(1)
      expect(failedHook.recorded[0]?.path).toBe(fakeBa)
      expect(failedHook.messages[0]).toContain(`installed and verified at ${fakeBa}`)
      expect(failedHook.messages[0]).not.toContain("INSTALL_FAILED")
      expect(failedHook.messages[0]).toContain("load the skill")
    } finally {
      if (savedBakuBin === undefined) delete process.env.BAKU_BIN
      else process.env.BAKU_BIN = savedBakuBin
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("shortReason strips URL queries, tokens and controls", () => {
    const auth = ["Bea", "rer ", "fixtureValue9988"].join("")
    const out = shortReason(`${auth} failed at https://example.com/file?${"token"}=abc\nline2`)
    expect(out).not.toContain("fixtureValue9988")
    expect(out).not.toContain("abc")
    expect(out).not.toContain("\n")
  })
})
