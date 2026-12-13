import { describe, expect, test } from "vitest"
import { parseOptions } from "../../src/options.js"

describe("parseOptions", () => {
  test("uses safe defaults when omitted", () => {
    expect(parseOptions(undefined)).toEqual({
      ok: true,
      options: {
        verifyBinary: true,
        session: "main",
        noOutputSchema: false,
        allowUntestedHost: false,
        access: "all",
      },
    })
  })

  test("accepts valid overrides", () => {
    const res = parseOptions({
      path: " /usr/local/bin/ba ",
      verifyBinary: false,
      installDir: "/workspaces/cache/baku-plugin",
      session: "film-01",
      runtimeDir: "/tmp/baku-rt",
      noOutputSchema: true,
      allowUntestedHost: true,
      access: "ask-changes",
    })
    expect(res).toEqual({
      ok: true,
      options: {
        path: "/usr/local/bin/ba",
        verifyBinary: false,
        installDir: "/workspaces/cache/baku-plugin",
        session: "film-01",
        runtimeDir: "/tmp/baku-rt",
        noOutputSchema: true,
        allowUntestedHost: true,
        access: "ask-changes",
      },
    })
  })

  test("rejects unknown keys and invalid session names", () => {
    expect(parseOptions({ nope: 1 }).ok).toBe(false)
    expect(parseOptions({ session: "-bad" }).ok).toBe(false)
    expect(parseOptions({ access: "admin" }).ok).toBe(false)
    expect(parseOptions([]).ok).toBe(false)
  })
})
