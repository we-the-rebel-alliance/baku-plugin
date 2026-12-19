import { describe, expect, test } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseBakuPin, platformKey, readBakuPin } from "../../src/provider/native.js"

const root = fileURLToPath(new URL("../../", import.meta.url))

describe("native pin", () => {
  test("reads and validates manifest/baku.json", () => {
    const pin = readBakuPin(root)
    expect(pin).toBeDefined()
    expect(pin!.version).toBe("0.7.5")
    expect(Object.keys(pin!.targets).sort()).toEqual(["darwin-arm64", "linux-x64-gnu", "win32-x64"])
    for (const target of Object.values(pin!.targets)) {
      expect(target!.archiveSha256).toMatch(/^[a-f0-9]{64}$/)
      expect(target!.executables.ba.sha256).toMatch(/^[a-f0-9]{64}$/)
      expect(target!.executables["ba-daemon"].sha256).toMatch(/^[a-f0-9]{64}$/)
    }
  })

  test("maps supported platforms and rejects unsupported ones", () => {
    expect(platformKey("darwin", "arm64")).toBe("darwin-arm64")
    expect(platformKey("linux", "x64")).toBe("linux-x64-gnu")
    expect(platformKey("win32", "x64")).toBe("win32-x64")
    expect(platformKey("darwin", "x64")).toBeUndefined()
    expect(platformKey("linux", "arm64")).toBeUndefined()
  })

  test("rejects URLs outside anoma.ly and github.com", () => {
    const raw = JSON.parse(readFileSync(join(root, "manifest", "baku.json"), "utf8"))
    raw.targets["linux-x64-gnu"].url = "https://evil.example.com/baku.tar.zst"
    expect(() => parseBakuPin(raw)).toThrow(/anoma\.ly and github\.com/)
  })
})
