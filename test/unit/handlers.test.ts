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
      version: "0.0.0-beta",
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
})
