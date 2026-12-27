import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { SERVER_NAME } from "./constants.js"
import type { BakuLiveStatus, BinarySource } from "./provider/binary.js"
import type { ServerSource } from "./provider/server.js"

const strings = { type: "array", items: { type: "string" } }
const count = { type: "integer", minimum: 0 }
const nullableString = { type: ["string", "null"] }
const nullableBoolean = { type: ["boolean", "null"] }

export type AccessLevel = "all" | "ask-changes" | "read-only"
export type State = "connected" | "connecting" | "failed" | "disabled" | "not_configured" | "conflict" | "host_untested"

export interface HostCheck {
  readonly version: string | null
  readonly range: string
  readonly tested: boolean
}

export function hostOf(manifest: Manifest, version: string): HostCheck {
  return { version: version === "" ? null : version, range: manifest.plugin.host.opencode, tested: manifest.plugin.host.tested.some((entry) => entry === version) }
}

export interface BinaryFacts {
  readonly path: string | null
  readonly version: string | null
  readonly source: BinarySource | null
  readonly verified: boolean
  readonly tested: boolean
  readonly supported: boolean
}

export interface ReportFacts {
  readonly server?: { readonly status: "connected" | "pending" | "disabled" | "failed" | "needs_auth"; readonly error?: string }
  readonly source?: ServerSource
  readonly host: HostCheck
  readonly level: AccessLevel
  readonly binary: BinaryFacts
  readonly binaryProblem?: string
  readonly probe?: { readonly version: string | null; readonly tested: boolean }
  readonly live?: BakuLiveStatus
  readonly tools?: readonly string[]
  readonly unguardedAgents: readonly string[]
  readonly problems?: readonly string[]
}

export interface Report {
  readonly version: string
  readonly state: State
  readonly error?: string
  readonly source?: ServerSource
  readonly host: HostCheck
  readonly binary: BinaryFacts
  readonly blenderVersion: string | null
  readonly daemons: number
  readonly gpu: {
    readonly enabled: boolean | null
    readonly backend: string | null
    readonly cyclesDevice: string | null
    readonly reason: string | null
  }
  readonly tools: number
  readonly unknownCount: number
  readonly unknownTools: readonly string[]
  readonly unguardedAgents: readonly string[]
  readonly access: { readonly run: number; readonly ask: number; readonly off: number }
  readonly accessMode: AccessLevel
  readonly problems: readonly string[]
  readonly nextStep: string
}

const STATE_TEXT: Record<State, string> = {
  connected: "connected",
  connecting: "connecting",
  failed: "failed",
  disabled: "disabled",
  not_configured: "not configured",
  conflict: "conflict",
  host_untested: "host untested",
}

function sourceText(source: ServerSource) {
  if (source.type === "plugin") return `${source.command}, registered by this plugin`
  if (source.type === "adopted") return `${source.command}, adopted from mcp.servers.${SERVER_NAME}`
  return `your mcp.servers.${SERVER_NAME} points at ${source.command}`
}

function binaryText({ binary }: Report) {
  const { path, version, source, verified, tested } = binary
  if (path === null) return "none"
  const flags = [verified ? "verified SHA-256" : "unverified", tested ? "pinned" : "untested"].join(", ")
  const origin = source === "option" ? "your path option" : source === "environment" ? "BAKU_BIN" : "the pinned release"
  return `ba ${version ?? "unknown version"} (${flags}; ${origin}) · ${path}`
}

function gpuText({ gpu }: Report) {
  if (gpu.enabled === null) return "unknown (no live daemon checked yet)"
  if (gpu.enabled) return `enabled (${gpu.backend ?? "GPU"}; Cycles ${gpu.cyclesDevice ?? "GPU"})`
  return `CPU Cycles only (${gpu.reason ?? "no GPU backend"})`
}

export function formatReport(status: Report) {
  const details = [status.error, status.source && sourceText(status.source)].filter(Boolean).join("; ")
  const lines = [
    "Baku status",
    `- Connection: ${STATE_TEXT[status.state]}${details ? ` (${details})` : ""}`,
    `- Access: ${status.access.run} run · ${status.access.ask} ask · ${status.access.off} off; option access is "${status.accessMode}"`,
    `- Binary: ${binaryText(status)}`,
    `- Blender: ${status.blenderVersion ?? "5.3.0 (starts on first scene call)"}`,
    `- Daemons: ${status.daemons} running`,
    `- Rendering: ${gpuText(status)}`,
    `- Tools: ${status.tools} available, ${status.unknownCount} unknown`,
    `- Agents without default rules: ${status.unguardedAgents.length ? status.unguardedAgents.join(", ") : "none"}`,
    `- OpenCode: ${status.host.version ?? "unknown version"} (${status.host.tested ? "tested" : "untested"}; supported range ${status.host.range})${status.problems.length ? `. ${status.problems.join(" ")}` : ""}`,
    `- Next step: ${status.nextStep}`,
  ]
  return lines.join("\n")
}

export const REPORT_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: [
    "version",
    "state",
    "host",
    "binary",
    "blenderVersion",
    "daemons",
    "gpu",
    "tools",
    "unknownCount",
    "unknownTools",
    "unguardedAgents",
    "access",
    "accessMode",
    "problems",
    "nextStep",
  ],
  properties: {
    version: { type: "string" },
    state: { enum: ["connected", "connecting", "failed", "disabled", "not_configured", "conflict", "host_untested"] },
    error: { type: "string" },
    source: {
      type: "object",
      required: ["type"],
      properties: { type: { enum: ["plugin", "adopted", "conflict"] }, command: { type: "string" }, expected: { type: "string" } },
    },
    host: {
      type: "object",
      required: ["version", "range", "tested"],
      properties: { version: nullableString, range: { type: "string" }, tested: { type: "boolean" } },
    },
    binary: {
      type: "object",
      required: ["path", "version", "source", "verified", "tested", "supported"],
      properties: {
        path: nullableString,
        version: nullableString,
        source: { enum: ["package", "option", "environment", null] },
        verified: { type: "boolean" },
        tested: { type: "boolean" },
        supported: { type: "boolean" },
      },
    },
    blenderVersion: nullableString,
    daemons: count,
    gpu: {
      type: "object",
      required: ["enabled", "backend", "cyclesDevice", "reason"],
      properties: {
        enabled: nullableBoolean,
        backend: nullableString,
        cyclesDevice: nullableString,
        reason: nullableString,
      },
    },
    tools: count,
    unknownCount: count,
    unknownTools: strings,
    unguardedAgents: strings,
    access: {
      type: "object",
      required: ["run", "ask", "off"],
      properties: { run: count, ask: count, off: count },
    },
    accessMode: { enum: ["all", "ask-changes", "read-only"] },
    problems: strings,
    nextStep: { type: "string" },
  },
}

export const ReportRpc = {
  id: "baku",
  methods: {
    report: {
      input: { type: "object", properties: {}, additionalProperties: false },
      output: REPORT_SCHEMA,
    },
  },
  events: {},
} as const
