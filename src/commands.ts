import type { Plugin } from "@opencode/plugin"
import { rulesFor, unguardedAgents as missingAgents } from "@we-the-rebel-alliance/plugin-contract/access"
import { redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { errorText, PINNED_VERSION } from "./constants.js"
import { packageRoot } from "./package.js"
import type { BakuProvider } from "./provider/index.js"
import { probeVersion, resolveBinary, stopAllDaemons, type BakuLiveStatus, type BinaryInfo } from "./provider/binary.js"
import { checkLinuxMissingLibs, platformKey } from "./provider/native.js"
import { reasonOf, shortReason } from "./redact.js"
import { formatReport } from "./report.js"
import { agentRules } from "./report-build.js"
import { dirname, join } from "node:path"

interface CommandContext {
  readonly command: Pick<Plugin.Context["command"], "transform">
  readonly session: Pick<Plugin.Context["session"], "synthetic">
  readonly agent: Pick<Plugin.Context["agent"], "list">
}

async function guarded(ctx: CommandContext, manifest: Manifest, provider: BakuProvider): Promise<{ agents: readonly string[]; problem?: string }> {
  try {
    const agents = (await ctx.agent.list()).data
    return { agents: missingAgents(agents, rulesFor(manifest, provider.options?.access ?? "all")) }
  } catch (error) {
    return {
      agents: [],
      problem: `UNAVAILABLE: the agent list could not be read (${redactReason(error instanceof Error ? error.message : String(error))}).`,
    }
  }
}

async function readReport(ctx: CommandContext, manifest: Manifest, provider: BakuProvider) {
  const agents = await guarded(ctx, manifest, provider)
  return provider.report(agents.agents, agents.problem === undefined ? [] : [agents.problem])
}

export function registerStatusCommand(ctx: CommandContext, manifest: Manifest, provider: BakuProvider) {
  return ctx.command.transform((editor) =>
    editor.add({
      name: "baku-status",
      description: "Show Baku's binary, Blender daemon, GPU status, tools and next step",
      execute: async ({ sessionID }) => {
        const text = await readReport(ctx, manifest, provider).then(
          (report) => {
            const lines = formatReport(report)
            return report.unguardedAgents.length === 0
              ? lines
              : `${lines}\n\nThe default rules to paste into each listed agent:\n${agentRules(manifest, report.accessMode)}`
          },
          (cause: unknown) => {
            const reason = shortReason(cause instanceof Error ? cause.message : String(cause))
            return errorText("STATUS_UNAVAILABLE", `Could not read Baku's status${reason ? ` (${reason})` : ""}.`, "Restart OpenCode, then run /baku-status again.")
          },
        )
        await ctx.session.synthetic({ sessionID, text, description: "Baku status", resume: false })
      },
    }),
  )
}

interface DoctorInput {
  readonly binary?: BinaryInfo
  readonly live: BakuLiveStatus
  readonly version: string | null
  readonly missingLibs: readonly string[]
  readonly problems: readonly string[]
}

export function renderDoctor(input: DoctorInput): string {
  const { binary, live } = input
  const lines = ["Baku doctor"]
  if (binary === undefined) {
    lines.push("- Binary: none", "- Next step: Run /baku-install, then restart OpenCode.")
    return lines.join("\n")
  }
  const version = input.version ?? binary.version ?? "unknown version"
  lines.push(`- Binary: ${binary.path}`)
  lines.push(
    `  ba ${version} · ${binary.verified ? "verified against manifest/baku.json" : "unverified"} · ${
      version === PINNED_VERSION ? `pinned ${PINNED_VERSION}` : `not the pinned ${PINNED_VERSION}`
    } · ${binary.platform}`,
  )
  if (input.missingLibs.length > 0) {
    lines.push(`- System libraries: missing ${input.missingLibs.join(", ")} (install libx11-6 libxext6 libsm6 libice6 libgl1)`)
  } else {
    lines.push("- System libraries: ok")
  }
  lines.push(`- Daemons: ${live.daemons.length} running`)
  for (const d of live.daemons) {
    lines.push(`  - session ${d.sessionId}${d.pid ? ` (pid ${d.pid})` : ""}${d.idleSeconds !== undefined ? `, idle ${d.idleSeconds.toFixed(1)}s` : ""}`)
  }
  if (live.gpu) {
    lines.push(
      `- Rendering: ${live.gpu.enabled ? `GPU (${live.gpu.backend ?? "unknown"}, Cycles ${live.gpu.cyclesDevice ?? "GPU"})` : `CPU Cycles (${live.gpu.reason ?? "no GPU"})`}`,
    )
  } else {
    lines.push("- Rendering: start a session or run `ba session.ping` to check GPU vs CPU Cycles")
  }
  if (input.problems.length > 0) lines.push(`- Problems: ${input.problems.join(" ")}`)
  return lines.join("\n")
}

export function registerDoctorCommand(ctx: CommandContext, provider: BakuProvider) {
  return ctx.command.transform((editor) =>
    editor.add({
      name: "baku-doctor",
      description: "Diagnose Baku's binary, system libraries, running daemons and GPU backend",
      execute: async ({ sessionID }) => {
        const binary = provider.binary
        const live = await provider.live(true)
        const probed = binary ? await probeVersion(binary.path) : { version: null, tested: false }
        const missingLibs = binary
          ? checkLinuxMissingLibs(join(dirname(binary.path), binary.path.toLowerCase().endsWith(".exe") ? "ba-daemon.exe" : "ba-daemon"))
          : []
        const text = renderDoctor({
          ...(binary ? { binary } : {}),
          live,
          version: probed.version,
          missingLibs,
          problems: provider.problems(),
        })
        await ctx.session.synthetic({ sessionID, text, description: "Baku doctor", resume: false })
      },
    }),
  )
}

export function registerInstallCommand(
  ctx: CommandContext,
  provider: BakuProvider,
  onInstalled?: () => Promise<void> | void,
) {
  return ctx.command.transform((editor) =>
    editor.add({
      name: "baku-install",
      description: "Download and verify the pinned Baku CLI and Blender 5.3 runtime",
      execute: async ({ sessionID }) => {
        const key = platformKey()
        if (key === undefined) {
          const text = errorText("UNSUPPORTED_PLATFORM", `No pinned Baku release exists for ${process.platform}-${process.arch}.`, 'Set the "path" option to a local ba executable.')
          await ctx.session.synthetic({ sessionID, text, description: "Baku install", resume: false })
          return
        }
        let text: string
        try {
          const info = await resolveBinary({
            packageRoot,
            cacheRoot: provider.cacheRoot,
            verify: provider.options?.verifyBinary !== false,
            mayDownload: async () => undefined,
          })
          await provider.setBinary(info)
          let activated = true
          try {
            await onInstalled?.()
          } catch {
            // Do not report a failed skill activation as INSTALL_FAILED after the binary is verified.
            activated = false
          }
          text = activated
            ? `Baku ${info.version ?? PINNED_VERSION} is installed and verified at ${info.path}. Restart OpenCode to connect the MCP server.`
            : `Baku ${info.version ?? PINNED_VERSION} is installed and verified at ${info.path}. Restart OpenCode to load the skill and connect the MCP server.`
        } catch (error) {
          const reason = error instanceof Error && "code" in error ? error.message : errorText("INSTALL_FAILED", reasonOf(error), "Check connectivity and try /baku-install again.")
          text = reason
        }
        await ctx.session.synthetic({ sessionID, text, description: "Baku install", resume: false })
      },
    }),
  )
}

export function registerStopDaemonsCommand(ctx: CommandContext, provider: BakuProvider) {
  return ctx.command.transform((editor) =>
    editor.add({
      name: "baku-stop-daemons",
      description: "Stop all running Baku Blender daemons cleanly",
      execute: async ({ sessionID }) => {
        const binary = provider.binary
        if (binary === undefined) {
          const text = errorText("BINARY_MISSING", "No Baku binary is configured or installed.", "Run /baku-install first.")
          await ctx.session.synthetic({ sessionID, text, description: "Stop Baku daemons", resume: false })
          return
        }
        const stopped = await stopAllDaemons(binary.path, provider.runtimeDir)
        const text = stopped.ok
          ? `Stopped Baku daemons. ${stopped.output || "No running daemons remained."}`
          : errorText("DAEMON_UNAVAILABLE", `Could not stop Baku daemons (${shortReason(stopped.output) ?? "unknown error"}).`, "Run /baku-doctor.")
        await ctx.session.synthetic({ sessionID, text, description: "Stop Baku daemons", resume: false })
      },
    }),
  )
}
