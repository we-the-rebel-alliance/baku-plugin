import { ACCESS_LEVELS, type AccessLevel } from "@we-the-rebel-alliance/plugin-contract/access"

export interface Options {
  readonly path?: string
  readonly verifyBinary: boolean
  readonly installDir?: string
  readonly session: string
  readonly runtimeDir?: string
  readonly noOutputSchema: boolean
  readonly allowUntestedHost: boolean
  readonly access: AccessLevel
}

export type ParseResult = { readonly ok: true; readonly options: Options } | { readonly ok: false; readonly problem: string }

const EXAMPLE = `"plugins": [{ "package": "github:we-the-rebel-alliance/baku-plugin", "options": { "access": "all" } }]`
const ACCEPTED = ["path", "verifyBinary", "installDir", "session", "runtimeDir", "noOutputSchema", "allowUntestedHost", "access"] as const
const SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

const invalid = (problem: string) => new Error(`OPTIONS_INVALID: ${problem}. Next step: fix the plugin options in opencode.json, for example ${EXAMPLE}.`)

const describe = (value: unknown) =>
  value === null ? "null" : Array.isArray(value) ? "an array" : typeof value === "string" ? JSON.stringify(value) : typeof value === "object" ? "an object" : String(value)

export function parseOptions(raw: unknown): ParseResult {
  const defaults: Options = {
    verifyBinary: true,
    session: "main",
    noOutputSchema: false,
    allowUntestedHost: false,
    access: "all",
  }
  try {
    if (raw === undefined || raw === null) return { ok: true, options: defaults }
    if (typeof raw !== "object" || Array.isArray(raw)) throw invalid(`The plugin options must be an object, found ${describe(raw)}`)
    const input = raw as Record<string, unknown>
    for (const key of Object.keys(input)) {
      if (!(ACCEPTED as readonly string[]).includes(key)) {
        throw invalid(`Unknown option "${key}". Accepted options: ${ACCEPTED.map((name) => `"${name}"`).join(", ")}`)
      }
    }
    const {
      path,
      verifyBinary = true,
      installDir,
      session = "main",
      runtimeDir,
      noOutputSchema = false,
      allowUntestedHost = false,
      access = "all",
    } = input
    if (path !== undefined && (typeof path !== "string" || path.trim() === "")) {
      throw invalid(`The option "path" must be a file path, found ${describe(path)}`)
    }
    if (typeof verifyBinary !== "boolean") throw invalid(`The option "verifyBinary" must be true or false, found ${describe(verifyBinary)}`)
    if (installDir !== undefined && (typeof installDir !== "string" || installDir.trim() === "")) {
      throw invalid(`The option "installDir" must be a directory path, found ${describe(installDir)}`)
    }
    if (typeof session !== "string" || !SESSION_NAME.test(session)) {
      throw invalid(`The option "session" must be 1-64 characters of [A-Za-z0-9._-] starting with a letter or digit, found ${describe(session)}`)
    }
    if (runtimeDir !== undefined && (typeof runtimeDir !== "string" || runtimeDir.trim() === "")) {
      throw invalid(`The option "runtimeDir" must be a directory path, found ${describe(runtimeDir)}`)
    }
    if (typeof noOutputSchema !== "boolean") throw invalid(`The option "noOutputSchema" must be true or false, found ${describe(noOutputSchema)}`)
    if (typeof allowUntestedHost !== "boolean") throw invalid(`The option "allowUntestedHost" must be true or false, found ${describe(allowUntestedHost)}`)
    if (typeof access !== "string" || !(ACCESS_LEVELS as readonly string[]).includes(access)) {
      throw invalid(`The option "access" must be ${ACCESS_LEVELS.map((value) => `"${value}"`).join(", ")}, found ${describe(access)}`)
    }
    return {
      ok: true,
      options: {
        ...(typeof path === "string" ? { path: path.trim() } : {}),
        verifyBinary,
        ...(typeof installDir === "string" ? { installDir: installDir.trim() } : {}),
        session,
        ...(typeof runtimeDir === "string" ? { runtimeDir: runtimeDir.trim() } : {}),
        noOutputSchema,
        allowUntestedHost,
        access: access as AccessLevel,
      },
    }
  } catch (error) {
    const message = (error as Error).message.replace(/^OPTIONS_INVALID: /, "").split(" Next step: ")[0] ?? "the plugin options could not be read."
    return { ok: false, problem: `OPTIONS_INVALID: ${message} Next step: fix the plugin options in opencode.json, then restart OpenCode.` }
  }
}
