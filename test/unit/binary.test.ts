import { afterAll, describe, expect, test } from "vitest"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseBakuVersion, readLiveStatus, resolveBinary } from "../../src/provider/binary.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const work = mkdtempSync(join(tmpdir(), "baku-bin-unit-"))
afterAll(() => rmSync(work, { recursive: true, force: true }))

describe("binary resolution", () => {
  test("parses ba version strings", () => {
    expect(parseBakuVersion("ba 0.7.5 (9664773 2026-12-18)")).toBe("0.7.5")
    expect(parseBakuVersion("0.7.5")).toBe("0.7.5")
    expect(parseBakuVersion("unknown")).toBeNull()
  })

  test("resolves optionPath and marks non-pinned files unverified", async () => {
    const bin = join(work, "custom-ba")
    writeFileSync(bin, "#!/bin/sh\necho 'ba 0.7.5'\n")
    chmodSync(bin, 0o755)
    const info = await resolveBinary({
      optionPath: bin,
      packageRoot: root,
      cacheRoot: join(work, "cache"),
      home: join(work, "empty-home"),
      env: {},
    })
    expect(info.source).toBe("option")
    expect(info.verified).toBe(false)
    expect(info.path).toBe(bin)
  })

  test("resolves BAKU_BIN from environment", async () => {
    const bin = join(work, "env-ba")
    writeFileSync(bin, "#!/bin/sh\necho 'ba 0.7.5'\n")
    chmodSync(bin, 0o755)
    const info = await resolveBinary({
      packageRoot: root,
      cacheRoot: join(work, "cache"),
      home: join(work, "empty-home"),
      env: { BAKU_BIN: bin },
    })
    expect(info.source).toBe("environment")
    expect(info.path).toBe(bin)
  })

  test("readLiveStatus falls back to running daemon metadata when main session is idle", async () => {
    const bin = join(work, "live-ba")
    writeFileSync(
      bin,
      [
        "#!/bin/sh",
        'if [ "$1" = "daemon" ] && [ "$2" = "list" ]; then',
        '  echo \'{"count":1,"sessions":[{"session_id":"film7-shot04","pid":99,"idle_seconds":1.5,"running":true,"blender_version":"5.3.0","gpu":{"enabled":false,"backend":"NONE","cycles_device":"CPU","reason":"no GPU"}}]}\'',
        "  exit 0",
        "fi",
        "exit 1",
        "",
      ].join("\n"),
    )
    chmodSync(bin, 0o755)
    const live = await readLiveStatus(bin, "main")
    expect(live.sessionRunning).toBe(true)
    expect(live.blenderVersion).toBe("5.3.0")
    expect(live.gpu).toEqual({ enabled: false, backend: "NONE", cyclesDevice: "CPU", reason: "no GPU" })
    expect(live.daemons).toEqual([{ sessionId: "film7-shot04", pid: 99, idleSeconds: 1.5 }])
  })

  test("readLiveStatus marks sessionRunning false when all entries are stopped", async () => {
    const bin = join(work, "stopped-ba")
    writeFileSync(
      bin,
      [
        "#!/bin/sh",
        'if [ "$1" = "daemon" ] && [ "$2" = "list" ]; then',
        '  echo \'{"count":1,"sessions":[{"session_id":"stale-shot","running":false,"blender_version":"5.3.0"}]}\'',
        "  exit 0",
        "fi",
        "exit 1",
        "",
      ].join("\n"),
    )
    chmodSync(bin, 0o755)
    const live = await readLiveStatus(bin, "main")
    expect(live.sessionRunning).toBe(false)
    expect(live.daemons).toEqual([{ sessionId: "stale-shot" }])
  })

  test("refuses missing optionPath and refuses download when mayDownload throws", async () => {
    await expect(
      resolveBinary({
        optionPath: join(work, "missing-ba"),
        packageRoot: root,
        cacheRoot: join(work, "cache"),
        home: join(work, "empty-home"),
        env: {},
      }),
    ).rejects.toMatchObject({ code: "BINARY_MISSING" })

    const isolatedHome = join(work, "isolated-home")
    mkdirSync(isolatedHome, { recursive: true })
    await expect(
      resolveBinary({
        packageRoot: root,
        cacheRoot: join(work, "empty-cache"),
        home: isolatedHome,
        env: {},
        platform: "darwin",
        arch: "arm64",
      }),
    ).rejects.toMatchObject({ code: "BINARY_MISSING" })
  })
})
