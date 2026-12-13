import "./isolate.js"
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import { cleanup, startHost } from "./harness.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const liveFixture = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as { tools: { name: string }[] }
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { version: string; capabilities: { methods: Record<string, unknown> } }

setDefaultTimeout(120_000)
afterAll(cleanup)

describe("baku-plugin in OpenCode 2.4.5", () => {
  test("registers all 36 MCP tools alongside status and report, plus skill and commands", async () => {
    const host = await startHost()
    try {
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "baku")
      expect(tools.find((t) => t.id === "baku_status")?.options?.permission).toBe("baku.status")
      expect(tools.find((t) => t.id === "baku_report")?.options?.permission).toBe("baku.report")
      for (const entry of liveFixture.tools) {
        expect(tools.some((t) => t.id === `baku_${entry.name}`), entry.name).toBe(true)
      }
      expect(tools).toHaveLength(38)

      const skills = (await host.probe().skill.list()) as { data: { id: string }[] }
      expect(skills.data.map((s) => s.id)).toContain("baku")

      const commands = (await host.probe().command.list()) as { data: { name: string }[] }
      for (const cmd of ["baku-status", "baku-doctor", "baku-install", "baku-stop-daemons"]) {
        expect(commands.data.map((c) => c.name)).toContain(cmd)
      }

      const status = await host.call("status", {})
      expect(status.ok).toBe(true)
      if (status.ok) expect(status.output).toMatchObject({ name: "baku", version: pkg.version, state: "ready", accounts: [] })

      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ version: pkg.version, state: "connected", tools: 38, unknownCount: 0 })
    } finally {
      await host.close()
    }
  })

  test("enforces read-only access rules across read, write, export, delete and admin methods", async () => {
    const host = await startHost({ options: { access: "read-only" } })
    try {
      const agents = (await host.probe().agent.list()) as {
        data: { id: string; permissions: { action: string; resource: string; effect: string }[] }[]
      }
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        expect(evaluate(agent.permissions as never, "baku.status", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "baku_scene_inspect", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "baku_script_run", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "baku_render_frame", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "baku_session_shutdown", "*")).toBe("deny")
      }
    } finally {
      await host.close()
    }
  })

  test("flags non-baku mcp.servers.baku config as conflict without masking plugin methods", async () => {
    const host = await startHost({
      config: { mcp: { servers: { baku: { type: "local", command: ["node", "unrelated-server.js"] } } } },
      expectTools: false,
    })
    try {
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "baku")
      expect(tools.map((t) => t.id).sort()).toEqual(["baku_report", "baku_status"])
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect((report.output as { state: string }).state).toBe("conflict")
    } finally {
      await host.close()
    }
  })

  test("matches live ba mcp tools when ba 0.5.1 is installed locally", () => {
    const localBa = "/workspaces/cache/baku/versions/0.5.1/bin/ba"
    if (!existsSync(localBa)) return
    const reqs = `${[
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "parity", version: "0.1" } } }),
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }),
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    ].join("\n")}\n`
    const out = execFileSync(localBa, ["mcp", "--session", "parity-check"], { input: reqs, encoding: "utf8" })
    const last = JSON.parse(out.trim().split("\n").at(-1)!) as { result: { tools: { name: string }[] } }
    for (const tool of last.result.tools) {
      expect(pkg.capabilities.methods[`mcp:${tool.name}`], tool.name).toBeDefined()
    }
  })
})
