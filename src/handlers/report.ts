import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { REPORT_SCHEMA, type Report } from "../report.js"
import { unguarded } from "./unguarded.js"

const EMPTY = { type: "object", properties: {}, additionalProperties: false }

interface ReportParts {
  readonly report: (unguardedAgents: readonly string[], extraProblems?: readonly string[]) => Promise<Report>
}

export function reportHandler(parts: ReportParts): MethodHandler {
  return {
    description: "Read Baku's diagnostic report: pinned binary, Blender version, running daemons, GPU/CPU backend and next step.",
    input: EMPTY,
    output: REPORT_SCHEMA,
    async run(_input, call) {
      const agents = await unguarded(call)
      return parts.report(agents.agents, agents.problem === undefined ? [] : [agents.problem])
    },
  }
}
