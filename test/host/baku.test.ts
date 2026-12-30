import "./isolate.js"
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import { cleanup, startHost } from "./harness.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const liveFixture = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as { tools: { name: string }[] }
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as {
  version: string
  capabilities: { methods: Record<string, { class: string }> }
}

setDefaultTimeout(120_000)
afterAll(cleanup)

describe("baku-plugin in OpenCode 2.6.7", () => {
  test("registers all 41 non-colliding MCP tools alongside status and report, plus skill and commands", async () => {
    const host = await startHost()
    try {
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "baku")
      expect(tools.find((t) => t.id === "baku_status")?.options?.permission).toBe("baku.status")
      expect(tools.find((t) => t.id === "baku_report")?.options?.permission).toBe("baku.report")
      for (const entry of liveFixture.tools) {
        expect(tools.some((t) => t.id === `baku_${entry.name}`), entry.name).toBe(true)
      }
      expect(tools).toHaveLength(43)

      const skills = (await host.probe().skill.list()) as { data: { id: string }[] }
      expect(skills.data.map((s) => s.id)).toContain("baku")

      const commands = (await host.probe().command.list()) as { data: { name: string }[] }
      for (const cmd of ["baku-status", "baku-doctor", "baku-install", "baku-stop-daemons"]) {
        expect(commands.data.map((c) => c.name)).toContain(cmd)
      }

      const status = await host.call("status", {})
      expect(status.ok).toBe(true)
      if (status.ok) {
        expect(status.output).toMatchObject({
          name: "baku",
          version: pkg.version,
          host: { version: "2.6.7", range: "2.6.7", tested: [] },
          state: "ready",
          accounts: [],
        })
      }

      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ version: pkg.version, state: "connected", tools: 43, unknownCount: 0 })
    } finally {
      await host.close()
    }
  })

  test("enforces read-only access rules across every read, write, export, delete and admin method", async () => {
    const host = await startHost({ options: { access: "read-only" } })
    try {
      const agents = (await host.probe().agent.list()) as {
        data: { id: string; permissions: { action: string; resource: string; effect: string }[] }[]
      }
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        for (const [name, item] of Object.entries(pkg.capabilities.methods)) {
          const action = name.startsWith("mcp:") ? `baku_${name.slice(4)}` : `baku.${name}`
          expect(evaluate(agent.permissions as never, action, "*"), action).toBe(item.class === "read" ? "allow" : "deny")
        }
      }
    } finally {
      await host.close()
    }
  })

  test("stays quiet on skills and MCP tools without prerequisites under default and read-only access while status and report still answer", async () => {
    for (const options of [{}, { access: "read-only" }]) {
      const host = await startHost({ useFakeBinary: false, options, expectTools: false })
      try {
        const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "baku")
        expect(tools.map((t) => t.id).sort()).toEqual(["baku_report", "baku_status"])
        const skills = (await host.probe().skill.list()) as { data: { id: string }[] }
        expect(skills.data.map((s) => s.id)).not.toContain("baku")
        const status = await host.call("status", {})
        expect(status.ok).toBe(true)
        if (status.ok) {
          const output = status.output as { state: string; accounts: unknown[]; nextStep: string | null; host: { tested: unknown[] } }
          expect(output.state).toBe("error")
          expect(output.accounts).toEqual([])
          expect(output.host.tested).toEqual([])
          expect(output.nextStep).toContain("/baku-install")
        }
        const report = await host.call("report", {})
        expect(report.ok).toBe(true)
        if (report.ok) expect((report.output as { state: string }).state).toBe("not_configured")
      } finally {
        await host.close()
      }
    }
  })

  test("allows read, write, export, delete and admin under access all without prompting", async () => {
    const host = await startHost({ options: { access: "all" } })
    try {
      const read = await host.callMcp("schema_search", { query: "render" })
      expect(read.ok, JSON.stringify(read)).toBe(true)
      expect(host.dispatchCount("schema_search")).toBe(1)

      const sessionID = await host.createSession()
      const reset = await host.callMcp("session_reset", { session: "stub" }, sessionID)
      expect(reset.ok).toBe(true)
      const rendered = await host.callMcp("render_frame", { session: "stub", path: "frame.png" }, sessionID)
      expect(rendered.ok, JSON.stringify(rendered)).toBe(true)
      expect(host.dispatchCount("render_frame")).toBe(1)
      expect(existsSync(join(host.bakuRoot, "out", "frame.png"))).toBe(true)

      const script = await host.callMcp("script_run", { session: "stub", code: "ADD_OBJECT" }, sessionID)
      expect(script.ok, JSON.stringify(script)).toBe(true)
      expect(host.dispatchCount("script_run")).toBe(1)

      const clear = await host.callMcp("bake_clear", { session: "stub" }, sessionID)
      expect(clear.ok, JSON.stringify(clear)).toBe(true)
      expect(host.dispatchCount("bake_clear")).toBe(1)

      const permissions = host.client.permission as unknown as { list(input: { sessionID: string }): Promise<unknown[]> }
      expect(await permissions.list({ sessionID })).toEqual([])

      const rpc = await host.call("render_frame", { session: "stub", path: "rpc.png" })
      expect(rpc.ok).toBe(false)
      expect(host.dispatchCount("render_frame")).toBe(1)
    } finally {
      await host.close()
    }
  })

  test("asks for mutating methods under ask-changes while reads run unasked", async () => {
    const host = await startHost({ options: { access: "ask-changes" } })
    try {
      const read = await host.callMcp("schema_search", { query: "render" })
      expect(read.ok, JSON.stringify(read)).toBe(true)
      expect(host.dispatchCount("schema_search")).toBe(1)

      const sessionID = await host.createSession()
      const promptTool = async (tool: string, args: Record<string, unknown>, decision: "once" | "reject") => {
        const call = host.callMcp(tool, args, sessionID)
        const prompt = await host.waitPermission(sessionID)
        if (prompt) await host.replyPermission(sessionID, prompt.id, decision)
        const result = await call
        return { prompt, result }
      }

      const resetApproved = await promptTool("session_reset", { session: "stub" }, "once")
      expect(resetApproved.prompt?.action).toBe("baku_session_reset")
      expect(resetApproved.result.ok, JSON.stringify(resetApproved.result)).toBe(true)

      const scriptRejected = await promptTool("script_run", { session: "stub", code: "ADD_OBJECT" }, "reject")
      expect(scriptRejected.prompt?.action).toBe("baku_script_run")
      expect(scriptRejected.result.ok).toBe(false)
      expect(host.dispatchCount("script_run")).toBe(0)

      const scriptApproved = await promptTool("script_run", { session: "stub", code: "ADD_OBJECT" }, "once")
      expect(scriptApproved.prompt?.action).toBe("baku_script_run")
      expect(scriptApproved.result.ok, JSON.stringify(scriptApproved.result)).toBe(true)
      expect(host.dispatchCount("script_run")).toBe(1)

      const clearRejected = await promptTool("bake_clear", { session: "stub" }, "reject")
      expect(clearRejected.prompt?.action).toBe("baku_bake_clear")
      expect(clearRejected.result.ok).toBe(false)
      expect(host.dispatchCount("bake_clear")).toBe(0)

      const clearApproved = await promptTool("bake_clear", { session: "stub" }, "once")
      expect(clearApproved.prompt?.action).toBe("baku_bake_clear")
      expect(clearApproved.result.ok, JSON.stringify(clearApproved.result)).toBe(true)
      expect(host.dispatchCount("bake_clear")).toBe(1)
    } finally {
      await host.close()
    }
  })

  test("refuses raw writes and exports under read-only access without dispatching", async () => {
    const host = await startHost({ options: { access: "read-only" } })
    try {
      const read = await host.callMcp("schema_search", { query: "render" })
      expect(read.ok, JSON.stringify(read)).toBe(true)
      expect(host.dispatchCount("schema_search")).toBe(1)

      const exported = await host.callMcp("render_frame", { session: "main", path: "x.png" })
      expect(exported.ok).toBe(false)
      expect(host.dispatchCount("render_frame")).toBe(0)
      const wrote = await host.callMcp("camera_fit", { session: "main" })
      expect(wrote.ok).toBe(false)
      expect(host.dispatchCount("camera_fit")).toBe(0)
      const rpc = await host.call("render_frame", { session: "main", path: "rpc.png" })
      expect(rpc.ok).toBe(false)
      expect(host.dispatchCount("render_frame")).toBe(0)
    } finally {
      await host.close()
    }
  })

  test("surfaces an uncertain synthetic outcome without an automatic retry", async () => {
    const host = await startHost({ options: { access: "all" } })
    try {
      const reset = await host.callMcp("session_reset", { session: "uncertain-film" })
      expect(reset.ok).toBe(true)
      host.writeControl({ uncertainTools: ["render_frame"] })
      const sessionID = await host.createSession()
      const answer = await host.callMcp("render_frame", { session: "uncertain-film", path: "uncertain.png" }, sessionID)
      const failed = !answer.ok || (answer.output as { isError?: boolean } | undefined)?.isError === true
      expect(failed).toBe(true)
      expect(host.dispatchCount("render_frame")).toBe(1)
      expect(existsSync(join(host.bakuRoot, "out", "uncertain.png"))).toBe(true)
      await Bun.sleep(50)
      expect(host.dispatchCount("render_frame")).toBe(1)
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

  test("matches the original pinned real Baku 0.7.5 catalogue fixture without running the binary", () => {
    const pinned = JSON.parse(readFileSync(join(repo, "manifest", "baku.json"), "utf8")) as { version: string }
    const catalogue = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as {
      version: string
      tools: { name: string }[]
    }
    expect(catalogue.version).toBe(pinned.version)
    expect(catalogue.tools.map((tool) => tool.name).sort()).toEqual(
      Object.keys(pkg.capabilities.methods)
        .filter((name) => name.startsWith("mcp:"))
        .map((name) => name.slice(4))
        .sort(),
    )
  })
})
