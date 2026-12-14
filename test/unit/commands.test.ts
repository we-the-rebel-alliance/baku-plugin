import { describe, expect, test } from "vitest"
import { renderDoctor } from "../../src/commands.js"
import { shortReason } from "../../src/redact.js"

describe("commands and redaction", () => {
  test("renderDoctor handles missing binary and live CPU/GPU states", () => {
    const missing = renderDoctor({
      host: { version: "2.5.1", range: ">=2.4.5 <2.6.0", tested: true },
      live: { daemons: [], sessionRunning: false, blenderVersion: null, gpu: null },
      version: null,
      missingLibs: [],
      problems: [],
    })
    expect(missing).toContain("/baku-install")

    const running = renderDoctor({
      binary: { path: "/bin/ba", version: "0.6.0", source: "package", verified: true, tested: true, supported: true, platform: "linux-x64" },
      host: { version: "2.5.1", range: ">=2.4.5 <2.6.0", tested: true },
      live: {
        daemons: [{ sessionId: "main", pid: 42, idleSeconds: 1.2 }],
        sessionRunning: true,
        blenderVersion: "5.3.0",
        gpu: { enabled: false, backend: "NONE", cyclesDevice: "CPU", reason: "no GPU" },
      },
      version: "0.6.0",
      missingLibs: ["libGL.so.1"],
      problems: [],
    })
    expect(running).toContain("session main (pid 42)")
    expect(running).toContain("missing libGL.so.1")
    expect(running).toContain("CPU Cycles")
  })

  test("shortReason strips URL queries, tokens and controls", () => {
    const auth = ["Bea", "rer ", "fixtureValue9988"].join("")
    const out = shortReason(`${auth} failed at https://example.com/file?${"token"}=abc\nline2`)
    expect(out).not.toContain("fixtureValue9988")
    expect(out).not.toContain("abc")
    expect(out).not.toContain("\n")
  })
})
