import type { Plugin } from "@opencode/plugin"
import { effectFor, rulesFor, type PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { hostInRange, type Manifest, type MethodItem } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { PINNED_VERSION, SERVER_NAME } from "./constants.js"
import type { BakuLiveStatus } from "./provider/binary.js"
import type { ServerSource } from "./provider/server.js"
import { shortReason } from "./redact.js"
import type { AccessLevel, BinaryFacts, HostCheck, Report, ReportFacts, State } from "./report.js"
import { VERSION } from "./version.js"

const NOTHING_TO_DO = "Nothing to do."
const SAFE_NAME = /^[a-z][a-z0-9_]{0,63}$/
const PLUGIN_NAME = "github:we-the-rebel-alliance/baku-plugin"

const STATE_OF = {
  connected: "connected",
  pending: "connecting",
  failed: "failed",
  disabled: "disabled",
  needs_auth: "failed",
} as const

const toolNames = (manifest: Manifest): readonly string[] =>
  Object.keys(manifest.methods).filter((method) => method.startsWith("mcp:")).map((method) => method.slice("mcp:".length))

const classifiedNames = (manifest: Manifest): readonly string[] =>
  Object.keys(manifest.methods).map((method) => (method.startsWith("mcp:") ? method.slice("mcp:".length) : method))

function accessCounts(manifest: Manifest, level: AccessLevel) {
  const counts = { run: 0, ask: 0, off: 0 }
  for (const method of toolNames(manifest)) {
    const item = manifest.methods[`mcp:${method}`] as MethodItem
    const effect = effectFor(item, level)
    if (effect === "allow") counts.run += 1
    else if (effect === "ask") counts.ask += 1
    else counts.off += 1
  }
  return counts
}

export function agentRules(manifest: Manifest, level: AccessLevel): string {
  const rules: readonly PermissionRule[] = rulesFor(manifest, level)
  return rules.map((rule, index) => `  ${JSON.stringify(rule)}${index < rules.length - 1 ? "," : ""}`).join("\n")
}

export function buildReport(manifest: Manifest, facts: ReportFacts): Report {
  const conflict = facts.source?.type === "conflict"
  const binaryState: State | undefined = facts.binaryProblem
    ? /^BINARY_MISSING|^UNSUPPORTED_PLATFORM/.test(facts.binaryProblem)
      ? "not_configured"
      : "failed"
    : undefined
  const hostOutside = facts.host.version === null || !hostInRange(facts.host.version)
  const registrationFailed = facts.problems?.some((problem) => problem.startsWith("SERVER_NOT_REGISTERED:"))
  const fallback = hostOutside && !registrationFailed ? "host_untested" : "not_configured"
  const state: State = conflict ? "conflict" : binaryState ?? (facts.server ? STATE_OF[facts.server.status] : fallback)

  const listed = facts.tools ?? []
  const known = new Set(classifiedNames(manifest))
  const unknown = listed.filter((tool) => !known.has(tool))
  const probe = facts.probe
  const binary: BinaryFacts = {
    ...facts.binary,
    version: probe?.version ?? facts.binary.version,
    tested: probe?.tested ?? (facts.binary.source === "package" && facts.binary.version === PINNED_VERSION),
  }
  const serverProblems: string[] = []
  if (facts.server?.status === "failed") {
    const detail = shortReason(facts.server.error ?? "unknown error") ?? "unknown error"
    serverProblems.push(`SERVER_NOT_REGISTERED: the ${SERVER_NAME} MCP server failed (${detail}). Next step: Run /baku-doctor and fix the first failed check.`)
  } else if (facts.server?.status === "pending") {
    serverProblems.push("the server is still connecting")
  } else if (facts.server?.status === "disabled") {
    serverProblems.push(`the ${SERVER_NAME} MCP server is disabled`)
  } else if (facts.server?.status === "needs_auth") {
    serverProblems.push("SERVER_NOT_REGISTERED: The local Baku server unexpectedly requested authentication. Next step: Check the baku MCP entry with /baku-doctor.")
  }

  const status: Omit<Report, "nextStep"> = {
    version: VERSION,
    state,
    ...(facts.server?.status === "failed" && facts.server.error ? { error: shortReason(facts.server.error) } : {}),
    ...(facts.source ? { source: facts.source } : {}),
    host: facts.host,
    binary,
    blenderVersion: facts.live?.blenderVersion ?? null,
    daemons: facts.live?.daemons.length ?? 0,
    gpu: facts.live?.gpu
      ? {
          enabled: facts.live.gpu.enabled,
          backend: facts.live.gpu.backend,
          cyclesDevice: facts.live.gpu.cyclesDevice,
          reason: facts.live.gpu.reason,
        }
      : { enabled: null, backend: null, cyclesDevice: null, reason: null },
    tools: listed.length,
    unknownCount: unknown.length,
    unknownTools: unknown.filter((name) => SAFE_NAME.test(name)).slice(0, 20),
    unguardedAgents: [...facts.unguardedAgents],
    access: accessCounts(manifest, facts.level),
    accessMode: facts.level,
    problems: [...new Set([...(facts.binaryProblem ? [facts.binaryProblem] : []), ...serverProblems, ...(facts.problems ?? [])])],
  }
  return { ...status, nextStep: nextStepOf(manifest, status) }
}

const testedText = (manifest: Manifest) =>
  manifest.plugin.host.tested.length === 0
    ? manifest.plugin.host.opencode
    : manifest.plugin.host.tested.length === 1
      ? manifest.plugin.host.tested[0]!
      : `${manifest.plugin.host.tested.slice(0, -1).join(", ")} or ${manifest.plugin.host.tested.at(-1)}`

function nextStepOf(manifest: Manifest, status: Omit<Report, "nextStep">): string {
  const fatal = status.problems.find((problem) => problem.startsWith("OPTIONS_INVALID"))
  if (fatal) return fatal.split(" Next step: ")[1] ?? "Fix the plugin options, then restart OpenCode."
  if (status.state === "conflict") {
    const source = status.source as Extract<ServerSource, { type: "conflict" }>
    return `Your OpenCode config defines mcp.servers.${SERVER_NAME} as ${source.command}, overriding the plugin's entry. Remove it and restart OpenCode, or set the plugin's "path" option.`
  }
  if (status.state === "host_untested") {
    return `Use OpenCode ${testedText(manifest)}. This release is untested and still starts; "allowUntestedHost" is ignored.`
  }
  if (status.state === "not_configured") {
    const unregistered = status.problems.find((problem) => problem.startsWith("SERVER_NOT_REGISTERED: "))
    if (unregistered) return unregistered.slice("SERVER_NOT_REGISTERED: ".length)
    return status.problems.find((problem) => problem.startsWith("BINARY_MISSING") || problem.startsWith("UNSUPPORTED_PLATFORM"))?.split(" Next step: ")[1] ?? "Run /baku-install, then restart OpenCode."
  }
  if (status.state === "failed") {
    return status.error
      ? `the ${SERVER_NAME} MCP server failed (${status.error.length > 110 ? `${status.error.slice(0, 109)}…` : status.error}). Run /baku-doctor.`
      : (status.problems[0]?.split(" Next step: ")[1] ?? "Run /baku-doctor and fix the first failed check.")
  }
  if (status.state === "disabled") return `The ${SERVER_NAME} MCP server is disabled. Enable it in /mcps or remove "disabled": true.`
  if (status.state === "connecting") return "Ask again in a few seconds."
  if (status.binary.source === "option" && status.binary.version !== null && !status.binary.tested) {
    return `The binary at ${status.binary.path} is ba ${status.binary.version}, not the pinned ${PINNED_VERSION}. Remove "path" to use the pinned release.`
  }
  if (status.unknownCount > 0) {
    return `Baku lists ${status.unknownCount} tool(s) this plugin does not classify. Update ${PLUGIN_NAME} to a matching release.`
  }
  if (status.unguardedAgents.length) {
    return "Put the default rules shown by /baku-status into each listed agent's permissions."
  }
  return NOTHING_TO_DO
}

interface ReportContext {
  readonly mcp: Pick<Plugin.Context["mcp"], "list">
  readonly tool: Pick<Plugin.Context["tool"], "list">
}

export async function readReport(
  manifest: Manifest,
  ctx: ReportContext,
  facts: Omit<ReportFacts, "host" | "level" | "unguardedAgents" | "binary" | "live"> & {
    readonly host: HostCheck
    readonly level: AccessLevel
    readonly binary: BinaryFacts
    readonly unguardedAgents: readonly string[]
    readonly live: () => Promise<BakuLiveStatus>
  },
): Promise<Report> {
  const [servers, tools, live] = await Promise.all([ctx.mcp.list(), ctx.tool.list(), facts.live()])
  const server = servers.data.find((entry) => entry.name === SERVER_NAME)
  return buildReport(manifest, {
    ...facts,
    ...(server ? { server: server.status } : {}),
    live,
    ...(live.reason ? { problems: [...(facts.problems ?? []), `DAEMON_UNAVAILABLE: ${shortReason(live.reason) ?? "live check failed"}.`] } : {}),
    tools: tools.filter((tool) => tool.options?.namespace === SERVER_NAME).map((tool) => tool.name),
  })
}
