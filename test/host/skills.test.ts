import "./isolate.js"
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parse } from "yaml"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const bundle = join(repo, "dist", "index.js")
if (!existsSync(bundle)) execFileSync(process.execPath, [join(repo, "scripts", "build.mjs")], { cwd: repo, stdio: "ignore" })

const root = mkdtempSync(join(repo, "test", ".skills-host-"))
setDefaultTimeout(120_000)
afterAll(() => rmSync(root, { recursive: true, force: true }))

const shippedNames = (): string[] =>
  readdirSync(join(repo, "skills"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()

function frontmatter(text: string): { description: string; content: string } {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"))
  if (!match) throw new Error("missing frontmatter")
  const front = parse(match[1]!) as { description?: unknown }
  if (typeof front.description !== "string") throw new Error("missing description")
  return { description: front.description, content: match[2]!.trim() }
}

describe("skills in OpenCode 2.6.7", () => {
  test("stays quiet when no ba binary is installed and registers the shipped skill when present", async () => {
    const pkgDir = join(root, "pkg")
    mkdirSync(join(pkgDir, "dist"), { recursive: true })
    cpSync(bundle, join(pkgDir, "dist", "index.js"))
    cpSync(join(repo, "package.json"), join(pkgDir, "package.json"))
    for (const s of shippedNames()) {
      const src = join(repo, "skills", s)
      const dst = join(pkgDir, "skills", s)
      mkdirSync(dirname(dst), { recursive: true })
      cpSync(src, dst, { recursive: true })
    }
    const projAbsent = join(root, "proj-absent")
    mkdirSync(projAbsent, { recursive: true })
    writeFileSync(join(projAbsent, "opencode.json"), "{}")

    const { OpenCode } = await import("@opencode/sdk")
    const plugin = (await import(pathToFileURL(join(pkgDir, "dist", "index.js")).href)).default
    const absentHost = await OpenCode.create({
      app: { name: "opencode", version: "2.6.7" },
      plugins: [plugin],
      database: { path: join(root, "opencode-absent.db") },
      models: { fetch: false },
      fs: { filewatcher: false },
      config: { directory: projAbsent },
      log: { level: "error", emit: () => undefined },
    })
    try {
      const session = await absentHost.sessions.create({ location: { directory: projAbsent }, agent: "build" })
      await absentHost.sessions.prompt({ sessionID: session.id, text: "hello", delivery: "queue" }).catch(() => undefined)
      const until = Date.now() + 20_000
      while (Date.now() < until) {
        const list = (await absentHost.plugin.list({ location: { directory: projAbsent } })) as { data: { id?: string; state?: { status?: string } }[] }
        if (list.data.some((p) => p.id === "baku" && p.state?.status === "active")) break
        await new Promise((r) => setTimeout(r, 100))
      }
      const skills = ((await absentHost.skill.list({ location: { directory: projAbsent } })) as { data: { id: string }[] }).data
      expect(skills.find((s) => s.id === "baku")).toBeUndefined()
    } finally {
      await absentHost.close()
    }

    const fakeBin = join(repo, "test", "fixtures", "fake-baku.mjs")
    const projPresent = join(root, "proj-present")
    mkdirSync(projPresent, { recursive: true })
    writeFileSync(join(projPresent, "opencode.json"), "{}")
    const { Plugin } = await import("@opencode/plugin")
    const configured = Plugin.define({
      id: plugin.id,
      setup: (ctx) => plugin.setup({ ...ctx, options: { path: fakeBin, verifyBinary: false, runtimeDir: join(root, "baku-rt") } } as never),
    })
    const host = await OpenCode.create({
      app: { name: "opencode", version: "2.6.7" },
      plugins: [configured],
      database: { path: join(root, "opencode-present.db") },
      models: { fetch: false },
      fs: { filewatcher: false },
      config: { directory: projPresent },
      log: { level: "error", emit: () => undefined },
    })
    try {
      const session = await host.sessions.create({ location: { directory: projPresent }, agent: "build" })
      await host.sessions.prompt({ sessionID: session.id, text: "load baku", delivery: "queue" }).catch(() => undefined)
      const until = Date.now() + 20_000
      while (Date.now() < until) {
        const list = (await host.plugin.list({ location: { directory: projPresent } })) as { data: { id?: string; state?: { status?: string } }[] }
        if (list.data.some((p) => p.id === "baku" && p.state?.status === "active")) break
        await new Promise((r) => setTimeout(r, 100))
      }
      const skills = ((await host.skill.list({ location: { directory: projPresent } })) as { data: { id: string; name: string; description?: string; content: string }[] }).data
      const found = skills.find((s) => s.id === "baku")
      expect(found).toBeDefined()
      const parsed = frontmatter(readFileSync(join(pkgDir, "skills", "baku", "SKILL.md"), "utf8"))
      expect(found!.description).toBe(parsed.description)
      expect(found!.content).toBe(parsed.content)
    } finally {
      await host.close()
    }
  })
})
