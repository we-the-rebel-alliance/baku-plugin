import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../..", import.meta.url))
const work = realpathSync(mkdtempSync(join(realpathSync("/tmp"), "baku-pack-")))

const tarball = (() => {
  chmodSync(join(root, "bin", "mcp.mjs"), 0o755)
  const out = execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", work], { cwd: root, encoding: "utf8" })
  return join(work, out.trim().split("\n").at(-1)!)
})()

beforeAll(() => {
  if (!existsSync(join(root, "dist", "index.js"))) execFileSync("node", ["scripts/build.mjs"], { cwd: root })
  mkdirSync(join(work, "unpacked"), { recursive: true })
  execFileSync("tar", ["-xzf", tarball, "-C", join(work, "unpacked")])
})

afterAll(() => rmSync(work, { recursive: true, force: true }))

describe("packed tarball", () => {
  test("ships dist bundles, bin wrapper, manifest, skills, assets and docs metadata without src", () => {
    const listed = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean)
      .map((line) => line.replace(/^package\//, ""))
    for (const wanted of [
      "dist/index.js",
      "dist/tui.js",
      "bin/mcp.mjs",
      "manifest/baku.json",
      "NOTICE",
      "README.md",
      "LICENSE",
      "CHANGELOG.md",
      "skills/baku/SKILL.md",
      "skills/baku/references/js.md",
      "skills/baku/references/animation.md",
      "skills/baku/references/scene.md",
      "assets/icon.svg",
      "assets/icon-128.png",
      "assets/icon-256.png",
      "presentation.v1.json",
    ]) {
      expect(listed, wanted).toContain(wanted)
    }
    expect(listed.filter((file) => file.startsWith("src/"))).toEqual([])
    expect(listed.filter((file) => file.endsWith(".d.ts"))).toEqual([])

    const pkg = JSON.parse(execFileSync("tar", ["-xzOf", tarball, "package/package.json"], { encoding: "utf8" }))
    expect(pkg.private).toBe(true)
    expect(pkg.version).toBe("0.0.0-beta.4")
    expect(pkg.capabilities.version).toBe(2)
    expect(pkg.capabilities.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
    expect(pkg.capabilities.accounts).toBeUndefined()
    expect(pkg.dependencies).toBeUndefined()
    expect(pkg.peerDependencies).toBeUndefined()

    const listing = execFileSync("tar", ["-tvzf", tarball, "package/bin/mcp.mjs"], { encoding: "utf8" })
    expect(listing.trim()).toStartWith("-rwxr-xr-x")
  })

  test("bundles are self-contained and TUI bundle stays compact", () => {
    for (const name of ["index.js", "tui.js"]) {
      const text = execFileSync("tar", ["-xzOf", tarball, `package/dist/${name}`], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })
      expect(text, name).not.toMatch(/from\s+["']\.\.?\//)
      expect(text, name).not.toMatch(/import\(\s*["']\.\.?\//)
    }
    const tui = execFileSync("tar", ["-xzOf", tarball, "package/dist/tui.js"], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })
    expect(Buffer.byteLength(tui)).toBeLessThan(30 * 1024)
    expect(tui).not.toContain("zod")
  })
})
