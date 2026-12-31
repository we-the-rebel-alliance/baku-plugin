import { describe, expect, test } from "vitest"
import { createHandlers } from "../../src/handlers/index.js"
import { manifest } from "../../src/manifest.js"
import { formatReport, REPORT_SCHEMA, type Report, type ReportFacts } from "../../src/report.js"
import { agentRules, buildReport, readReport } from "../../src/report-build.js"

function sampleReport(overrides: Partial<ReportFacts> = {}): Report {
  return buildReport(manifest, {
    host: { version: "2.6.7", range: "2.6.7", tested: true },
    level: "all",
    binary: { path: "/bin/ba", version: "0.7.5", source: "package", verified: true, tested: true, supported: true },
    live: { daemons: [{ sessionId: "main", pid: 123, idleSeconds: 1.5 }], blenderVersion: "5.3.0", gpu: { enabled: false, backend: "NONE", cyclesDevice: "CPU", reason: "no GPU" } },
    server: { status: "connected" },
    tools: ["scene_inspect", "script_run", "render_frame"],
    unguardedAgents: [],
    ...overrides,
  })
}

describe("handlers and report", () => {
  test("status and report handlers answer valid schema outputs", async () => {
    const report = sampleReport()
    const handlers = createHandlers({
      manifest,
      version: "0.0.12",
      hostVersion: "2.6.7",
      report: async () => report,
    })

    const call = {
      unguardedAgents: async () => ({ ok: true as const, agents: [] }),
    }
    const statusRes = (await handlers.status!.run({}, call as never)) as Record<string, unknown>
    expect(statusRes.name).toBe("baku")
    expect(statusRes.state).toBe("ready")
    expect(statusRes.accounts).toEqual([])
    expect(statusRes.nextStep).toBeNull()

    const reportRes = (await handlers.report!.run({}, call as never)) as Report
    expect(reportRes.blenderVersion).toBe("5.3.0")
    expect(reportRes.daemons).toBe(1)
    expect(reportRes.gpu.cyclesDevice).toBe("CPU")
    expect(REPORT_SCHEMA.required).toContain("blenderVersion")
  })

  test("formatReport, agentRules and readReport handle conflicts and live reads", async () => {
    const rep = sampleReport()
    const text = formatReport(rep)
    expect(text).toContain("Baku status")
    expect(text).toContain("Blender: 5.3.0")
    expect(text).toContain("CPU Cycles only")
    expect(agentRules(manifest, "ask-changes")).toContain('"baku_script_run"')

    const read = await readReport(
      manifest,
      {
        mcp: { list: async () => ({ data: [{ name: "baku", status: { status: "connected" } }] }) as never },
        tool: { list: async () => [{ id: "baku_scene_inspect", name: "scene_inspect", options: { namespace: "baku" } }] as never },
      },
      {
        host: { version: "2.6.7", range: "2.6.7", tested: true },
        level: "all",
        binary: { path: "/bin/ba", version: "0.7.5", source: "package", verified: true, tested: true, supported: true },
        unguardedAgents: [],
        live: async () => ({ daemons: [], blenderVersion: null, gpu: null }),
      },
    )
    expect(read.state).toBe("connected")
    expect(read.tools).toBe(1)
  })

  test("host_untested names the supported release without an undefined or ignored override", () => {
    const report = buildReport(manifest, {
      host: { version: "2.6.4", range: "2.6.7", tested: false },
      level: "all",
      binary: { path: "/bin/ba", version: "0.7.5", source: "package", verified: true, tested: true, supported: true },
      unguardedAgents: [],
    })
    expect(report.state).toBe("host_untested")
    expect(report.nextStep).toContain("OpenCode 2.6.7")
    expect(report.nextStep).not.toContain("undefined")
    expect(report.nextStep).not.toContain("allowUntestedHost\": true")
    expect(report.nextStep).toContain("ignored")
  })

  test("an untested host still reports actionable binary and registration failures", () => {
    const host = { version: "2.6.6", range: "2.6.7", tested: false }
    const missing = sampleReport({ host, server: undefined, binaryProblem: "BINARY_MISSING: No ba. Next step: Run /baku-install." })
    expect(missing.state).toBe("not_configured")
    expect(missing.nextStep).toBe("Run /baku-install.")
    const invalid = sampleReport({ host, server: undefined, binaryProblem: "BINARY_UNVERIFIED: Wrong digest. Next step: Check the pin." })
    expect(invalid.state).toBe("failed")
    expect(invalid.nextStep).toBe("Check the pin.")
    const absent = sampleReport({ host, server: undefined, problems: ["SERVER_NOT_REGISTERED: Node is missing. Next step: Install Node."] })
    expect(absent.nextStep).toContain("Install Node.")
    expect(absent.host.tested).toBe(false)
  })

  test("an unexpected auth challenge on the local server points to diagnostics", () => {
    const report = sampleReport({ server: { status: "needs_auth" } })
    expect(report.state).toBe("failed")
    expect(report.nextStep).toContain("/baku-doctor")
    expect(report.problems.join(" ")).not.toContain("sign-in")
  })

  test("unknown MCP tools are counted honestly and called out in the next step", async () => {
    const read = await readReport(
      manifest,
      {
        mcp: { list: async () => ({ data: [{ name: "baku", status: { status: "connected" } }] }) as never },
        tool: {
          list: async () =>
            [
              { id: "baku_scene_inspect", name: "scene_inspect", options: { namespace: "baku" } },
              { id: "baku_rogue_tool", name: "rogue_tool", options: { namespace: "baku" } },
            ] as never,
        },
      },
      {
        host: { version: "2.6.7", range: "2.6.7", tested: true },
        level: "read-only",
        binary: { path: "/bin/ba", version: "0.7.5", source: "package", verified: true, tested: true, supported: true },
        unguardedAgents: [],
        live: async () => ({ daemons: [], blenderVersion: null, gpu: null }),
      },
    )
    expect(read.tools).toBe(2)
    expect(read.unknownCount).toBe(1)
    expect(read.unknownTools).toEqual(["rogue_tool"])
    expect(read.nextStep).toContain("does not classify")
  })

  test("status reports failed and pending MCP servers honestly", async () => {
    const failed = await readReport(
      manifest,
      {
        mcp: { list: async () => ({ data: [{ name: "baku", status: { status: "failed", error: "env: node: No such file or directory" } }] }) as never },
        tool: { list: async () => [] as never },
      },
      {
        host: { version: "2.6.7", range: "2.6.7", tested: true },
        level: "all",
        binary: { path: "/bin/ba", version: "0.7.5", source: "package", verified: true, tested: true, supported: true },
        unguardedAgents: [],
        live: async () => ({ daemons: [], blenderVersion: null, gpu: null }),
      },
    )
    expect(failed.state).toBe("failed")
    expect(failed.problems.some((p) => p.includes("env: node: No such file or directory"))).toBe(true)

    const pending = await readReport(
      manifest,
      {
        mcp: { list: async () => ({ data: [{ name: "baku", status: { status: "pending" } }] }) as never },
        tool: { list: async () => [] as never },
      },
      {
        host: { version: "2.6.7", range: "2.6.7", tested: true },
        level: "all",
        binary: { path: "/bin/ba", version: "0.7.5", source: "package", verified: true, tested: true, supported: true },
        unguardedAgents: [],
        live: async () => ({ daemons: [], blenderVersion: null, gpu: null }),
      },
    )
    expect(pending.state).toBe("connecting")
    expect(pending.problems).toContain("the server is still connecting")
    expect(pending.nextStep).toBe("Ask again in a few seconds.")

    const handlers = createHandlers({ manifest, version: "0.0.12", hostVersion: "2.6.7", report: async () => failed })
    const statusRes = (await handlers.status!.run({}, { unguardedAgents: async () => ({ ok: true as const, agents: [] }) } as never)) as Record<string, unknown>
    expect(statusRes.state).toBe("error")
    expect(JSON.stringify(statusRes)).toContain("env: node: No such file or directory")

    const pendingHandlers = createHandlers({ manifest, version: "0.0.12", hostVersion: "2.6.7", report: async () => pending })
    const pendingRes = (await pendingHandlers.status!.run({}, { unguardedAgents: async () => ({ ok: true as const, agents: [] }) } as never)) as Record<string, unknown>
    expect(pendingRes.state).toBe("error")
    expect(pendingRes.nextStep).toBe("Ask again in a few seconds.")
  })

  test("status names the reason and the next step when the server is missing or failed", async () => {
    const facts = {
      host: { version: "2.6.7", range: "2.6.7", tested: true },
      level: "all" as const,
      binary: { path: "/bin/ba", version: "0.7.5", source: "package" as const, verified: true, tested: true, supported: true },
      unguardedAgents: [],
    }
    const nextStep = async (more: Partial<Parameters<typeof buildReport>[1]>) => {
      const report = buildReport(manifest, { ...facts, ...more })
      const handlers = createHandlers({ manifest, version: "0.0.12", hostVersion: "2.6.7", report: async () => report })
      return ((await handlers.status!.run({}, { unguardedAgents: async () => ({ ok: true as const, agents: [] }) } as never)) as { nextStep: string }).nextStep
    }
    const missing = await nextStep({
      problems: ["SERVER_NOT_REGISTERED: Node is missing and OpenCode's runtime is unavailable, so the baku MCP server cannot start. Next step: Install Node.js 20 or newer, or restart OpenCode."],
    })
    expect(missing).toMatch(/^Node is missing .* Install Node\.js 20 or newer, or restart OpenCode\.$/)
    const failed = await nextStep({ server: { status: "failed", error: "Connection closed: the program said something long. ".repeat(6) } })
    expect(failed).toMatch(/^the baku MCP server failed \(Connection closed.*…\)\. Run \/baku-doctor\.$/)
  })
})
