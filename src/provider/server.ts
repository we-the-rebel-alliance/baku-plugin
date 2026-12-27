import type { Plugin } from "@opencode/plugin"
import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { join } from "node:path"
import { errorText, SERVER_NAME } from "../constants.js"
import type { Options } from "../options.js"
import { packageRoot } from "../package.js"
import { reasonOf } from "../redact.js"
import type { BinaryInfo } from "./binary.js"
import { resolveScriptRuntime, type RuntimeDeps } from "./runtime.js"

const MAX_SOCKET_BYTES = 96

export function resolveRuntimeDir(
  optionRuntimeDir: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir(),
  platform: string = process.platform,
  uid: number | undefined = typeof process.getuid === "function" ? process.getuid() : undefined,
): string | undefined {
  if (optionRuntimeDir !== undefined) return optionRuntimeDir
  if (env.BAKU_RUNTIME_DIR !== undefined && env.BAKU_RUNTIME_DIR !== "") return undefined
  if (platform === "win32") return undefined
  const sampleSocket = join(home, ".baku", "s", "0123456789abcdef.sock")
  if (Buffer.byteLength(sampleSocket) <= MAX_SOCKET_BYTES) return undefined
  const hash = createHash("sha256")
    .update(`${uid ?? ""}\0${home}`)
    .digest("hex")
    .slice(0, 12)
  return join("/tmp", `baku-${hash}`)
}

const wrapperPath = () => join(packageRoot, "bin", "mcp.mjs")

export function serverCommand(info: BinaryInfo, options: Pick<Options, "session" | "noOutputSchema">): string[] {
  const pinnedArgs =
    info.pinnedBaSha256 !== undefined && info.pinnedDaemonSha256 !== undefined
      ? ["--pinned", info.pinnedBaSha256, info.pinnedDaemonSha256]
      : []
  const mcpArgs = ["mcp", "--session", options.session, ...(options.noOutputSchema ? ["--no-output-schema"] : [])]
  return [wrapperPath(), ...pinnedArgs, info.path, ...mcpArgs]
}

export function serverEnvironment(options: Pick<Options, "runtimeDir">): Record<string, string> {
  return options.runtimeDir !== undefined ? { BAKU_RUNTIME_DIR: options.runtimeDir } : {}
}

export function resolveServerEntry(
  info: BinaryInfo,
  options: Pick<Options, "session" | "noOutputSchema" | "runtimeDir">,
  deps?: RuntimeDeps,
): { readonly command: readonly string[]; readonly environment: Record<string, string> } | undefined {
  const [, ...args] = serverCommand(info, options)
  const runtime = resolveScriptRuntime(wrapperPath(), args, deps)
  if (runtime === undefined) return undefined
  return {
    command: runtime.command,
    environment: { ...serverEnvironment(options), ...runtime.environment },
  }
}

const commandText = (command: readonly string[]) => command.join(" ")

export type ServerSource =
  | { readonly type: "plugin"; readonly command: string }
  | { readonly type: "adopted"; readonly command: string }
  | { readonly type: "conflict"; readonly command: string; readonly expected: string }

function owned(command: unknown): boolean {
  if (!Array.isArray(command) || command.length < 2) return false
  const parts = command.filter((part): part is string => typeof part === "string")
  if (parts.length !== command.length) return false
  if (parts.some((part) => /[/\\]baku-plugin[/\\]bin[/\\]mcp\.mjs$/.test(part))) return true
  const mcpIndex = parts.indexOf("mcp")
  if (mcpIndex <= 0) return false
  const program = parts[mcpIndex - 1] ?? ""
  return /(^|[/\\])ba(\.exe)?$/.test(program)
}

export function registerServer(
  mcp: Pick<Plugin.Context["mcp"], "transform">,
  entry: { readonly command: readonly string[]; readonly environment: Record<string, string> } | undefined,
  record: (source: ServerSource | undefined, problem?: string) => void,
) {
  return mcp.transform((editor) => {
    try {
      const existing = editor.get(SERVER_NAME)
      if (existing === undefined) {
        if (entry === undefined) return record(undefined)
        editor.set(SERVER_NAME, { type: "local", command: [...entry.command], environment: { ...entry.environment } })
        return record({ type: "plugin", command: commandText(entry.command) })
      }
      if (existing.type !== "local") {
        return record({
          type: "conflict",
          command: existing.type,
          expected: entry === undefined ? "the pinned ba binary" : commandText(entry.command),
        })
      }
      if (!owned(existing.command)) {
        return record({
          type: "conflict",
          command: commandText(existing.command.filter((part): part is string => typeof part === "string")),
          expected: entry === undefined ? "the pinned ba binary" : commandText(entry.command),
        })
      }
      if (entry === undefined) {
        return record({ type: "adopted", command: commandText(existing.command.filter((part): part is string => typeof part === "string")) })
      }
      editor.update(SERVER_NAME, (config) => {
        if (config.type !== "local") return
        config.command = [...entry.command]
        const environment =
          config.environment !== null && typeof config.environment === "object" && !Array.isArray(config.environment)
            ? config.environment
            : {}
        config.environment = { ...environment, ...entry.environment }
      })
      record({ type: "adopted", command: commandText(entry.command) })
    } catch (error) {
      record(undefined, errorText("SERVER_NOT_REGISTERED", `The ${SERVER_NAME} MCP server could not be registered (${reasonOf(error)}).`, "Restart OpenCode."))
    }
  })
}
