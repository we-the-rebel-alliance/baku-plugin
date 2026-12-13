import { afterAll, describe, expect, test } from "vitest"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseBakuVersion, resolveBinary } from "../../src/provider/binary.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const work = mkdtempSync(join(tmpdir(), "baku-bin-unit-"))
afterAll(() => rmSync(work, { recursive: true, force: true }))

describe("binary resolution", () => {
  test("parses ba version strings", () => {
    expect(parseBakuVersion("ba 0.5.1 (897b091 2026-12-12)")).toBe("0.5.1")
    expect(parseBakuVersion("0.5.1")).toBe("0.5.1")
    expect(parseBakuVersion("unknown")).toBeNull()
  })

  test("resolves optionPath and marks non-pinned files unverified", async () => {
    const bin = join(work, "custom-ba")
    writeFileSync(bin, "#!/bin/sh\necho 'ba 0.5.1'\n")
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
    writeFileSync(bin, "#!/bin/sh\necho 'ba 0.5.1'\n")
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
