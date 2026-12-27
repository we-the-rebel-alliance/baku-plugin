import { describe, expect, test } from "vitest"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { installBaku, parseBakuPin, platformKey, readBakuPin } from "../../src/provider/native.js"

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

  test("cancels an install before fetching and cleans partial downloads without fallback", async () => {
    const pin = readBakuPin(root)!
    const work = mkdtempSync(join(tmpdir(), "baku-cancel-"))
    try {
      const preAborted = new AbortController()
      preAborted.abort()
      let calls = 0
      const neverFetch = (async () => {
        calls += 1
        throw new Error("fetch should not run")
      }) as unknown as typeof fetch
      await expect(
        installBaku({ pin, key: "darwin-arm64", cacheRoot: join(work, "cache"), signal: preAborted.signal, fetchImpl: neverFetch }),
      ).rejects.toMatchObject({ code: "INSTALL_FAILED" })
      expect(calls).toBe(0)

      const controller = new AbortController()
      const abortingFetch = ((_url: string, init?: RequestInit) => {
        calls += 1
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal
          const fail = () => {
            const error = new Error("aborted")
            error.name = "AbortError"
            reject(error)
          }
          if (signal?.aborted) fail()
          else signal?.addEventListener("abort", fail, { once: true })
          setTimeout(() => controller.abort(), 10)
        })
      }) as unknown as typeof fetch
      await expect(
        installBaku({ pin, key: "darwin-arm64", cacheRoot: join(work, "cache"), signal: controller.signal, fetchImpl: abortingFetch }),
      ).rejects.toMatchObject({ code: "INSTALL_FAILED" })
      expect(calls).toBe(1)
      const stages = readdirSync(join(work, "cache", "native", pin.version, "darwin-arm64"))
      expect(stages.filter((entry) => entry.startsWith(".stage-"))).toEqual([])
      expect(existsSync(join(work, "cache", "native", pin.version, "darwin-arm64", pin.targets["darwin-arm64"]!.rootDir))).toBe(false)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})
