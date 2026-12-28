import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { ACCESS_LEVELS, evaluate, rulesFor } from "@we-the-rebel-alliance/plugin-contract/access"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { assertHost, missingHostApis } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../../src/manifest.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const liveTools = JSON.parse(readFileSync(join(root, "test/fixtures/live-tools.json"), "utf8")) as { tools: { name: string; readOnly: boolean }[] }
const fixture = JSON.parse(readFileSync(join(root, "fixtures/conformance.json"), "utf8")) as {
  plugin: string
  namespace: string
  events: { emitted: unknown[]; status: Record<string, unknown> }
}
const presentation = JSON.parse(readFileSync(join(root, "presentation.v1.json"), "utf8")) as Record<string, unknown>

describe("manifest", () => {
  test("validates cleanly under the v2 plugin contract", () => {
    const checked = checkManifest(pkg.capabilities)
    expect(checked.ok).toBe(true)
    expect(pkg.version).toBe("0.0.0-beta.3")
    expect(pkg.capabilities.version).toBe(2)
    expect(manifest.plugin.name).toBe("baku")
    expect(manifest.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
    expect(pkg.capabilities.accounts).toBeUndefined()
    expect(manifest.accounts).toBeUndefined()
    expect((pkg.capabilities.options.properties.allowUntestedHost as { title: string; description: string }).title).toContain("Ignored")
    expect((pkg.capabilities.options.properties.allowUntestedHost as { title: string; description: string }).description).toContain("Ignored")
    expect((pkg.capabilities.options.properties.allowUntestedHost as { description: string }).description).toContain("untested releases start")
    expect(manifest.sources).toEqual([])
    expect(manifest.actions).toEqual([])
    expect(manifest.events).toEqual({})
    expect(manifest.toolList).toEqual({ stable: true })
    expect(manifest.methods.status?.class).toBe("read")
    expect(manifest.methods.report?.class).toBe("read")
    for (const [name, item] of Object.entries(manifest.methods)) {
      expect(item.accounts ?? "none", name).toBe("none")
    }
  })

  test("is account-free in the manifest, fixture and presentation sidecar", () => {
    expect(Object.hasOwn(pkg.capabilities, "accounts")).toBe(false)
    expect((pkg.capabilities.options.properties as Record<string, unknown>).accounts).toBeUndefined()
    expect(fixture.plugin).toBe("@we-the-rebel-alliance/baku-plugin")
    expect(fixture.events.emitted).toEqual([])
    expect(fixture.events.status).toMatchObject({
      name: "baku",
      version: "0.0.0-beta.3",
      host: { version: "2.6.7", range: "2.6.7", tested: [] },
      state: "ready",
      accounts: [],
      nextStep: null,
    })
    expect(presentation).not.toHaveProperty("connection")
    expect(presentation.schemaVersion).toBe(1)
    expect(presentation.provider).toMatchObject({ id: "baku", label: "Baku" })
  })

  test("starts on every host, reports untested status and refuses only a missing required API", () => {
    const exact = assertHost({ app: { version: "2.6.7" }, options: { allowUntestedHost: false } }, manifest)
    expect(exact.version).toBe("2.6.7")
    expect(exact.tested).toBe(false)
    expect(exact.note).toContain("has not been recorded as tested yet")
    for (const version of ["2.6.4", "2.6.5", "2.6.6", "2.7.0", "3.0.0"]) {
      const status = assertHost({ app: { version }, options: { allowUntestedHost: true } }, manifest)
      expect(status.version, version).toBe(version)
      expect(status.tested, version).toBe(false)
      expect(status.note, version).toContain("untested")
    }
    const blank = { app: { version: "" }, options: { allowUntestedHost: true } }
    expect(missingHostApis(blank)).toContain("ctx.app.version")
    expect(() => assertHost(blank, manifest)).toThrow(/^UNAVAILABLE: baku needs ctx\.app\.version/)
    const missing = { app: { version: "2.7.0" }, options: { allowUntestedHost: true }, agent: {} }
    expect(missingHostApis(missing)).toContain("ctx.permission.assert")
    expect(() => assertHost(missing, manifest)).toThrow(/^UNAVAILABLE: baku needs .*ctx\.rpc\.register/)
  })

  test("classifies every live ba mcp tool truthfully as read, modifying, local export, delete or admin", () => {
    const liveNames = liveTools.tools.map((tool) => tool.name).sort()
    const mcpNames = Object.keys(manifest.methods)
      .filter((name) => name.startsWith("mcp:"))
      .map((name) => name.slice(4))
      .sort()
    expect(mcpNames).toEqual(liveNames)

    const readExpected = [
      "asset_library",
      "ba_describe",
      "camera_project",
      "config_get",
      "job_list",
      "job_status",
      "job_wait",
      "schema_describe",
      "schema_search",
      "scene_inspect",
      "scene_object_inspect",
      "scene_overlaps",
      "scene_validate",
      "session_info",
      "session_list",
      "session_ping",
      "snapshot_diff",
      "wait",
    ].sort()
    const writeExpected = [
      "asset_catalog",
      "asset_import",
      "asset_load",
      "bake_physics",
      "camera_fit",
      "config_set",
      "job_cancel",
      "mesh_bmesh_ops",
      "put",
      "session_open",
      "session_reset",
      "session_save",
      "snapshot_restore",
      "snapshot_save",
      "task",
    ].sort()
    const localExports = ["asset_export", "image_save", "render_contact_sheet", "render_frame", "render_sequence"]
    const deletes = ["bake_clear", "session_shutdown"]
    const admins = ["script_run"]

    const byClass = (value: string) =>
      Object.keys(manifest.methods)
        .filter((name) => name.startsWith("mcp:") && manifest.methods[name]?.class === value)
        .map((name) => name.slice(4))
        .sort()
    expect(byClass("read")).toEqual(readExpected)
    expect(byClass("write")).toEqual(writeExpected)
    expect(byClass("export")).toEqual([...localExports].sort())
    expect(byClass("delete")).toEqual([...deletes].sort())
    expect(byClass("admin")).toEqual([...admins].sort())
    expect([...readExpected, ...writeExpected, ...localExports, ...deletes, ...admins].sort()).toEqual(liveNames)
    expect(manifest.methods["mcp:script_run"]?.class).toBe("admin")
    expect(manifest.methods["mcp:asset_import"]?.class).toBe("write")
    expect(manifest.methods["mcp:asset_catalog"]?.class).toBe("write")
    expect(manifest.methods["mcp:session_shutdown"]?.class).toBe("delete")
    expect(manifest.methods["mcp:bake_clear"]?.class).toBe("delete")
    expect(manifest.methods["mcp:scene_inspect"]?.class).toBe("read")
    expect(manifest.methods["mcp:session_list"]?.class).toBe("read")
    expect(manifest.methods["mcp:wait"]?.class).toBe("read")
    expect(manifest.methods["mcp:task"]?.class).toBe("write")
    expect(manifest.methods["mcp:put"]?.class).toBe("write")
  })

  test("marks export, delete, admin and non-local write methods as ask", () => {
    const nonLocalWrites = [
      "mcp:asset_catalog",
      "mcp:asset_import",
      "mcp:asset_load",
      "mcp:config_set",
      "mcp:job_cancel",
      "mcp:put",
      "mcp:session_open",
      "mcp:session_save",
      "mcp:task",
    ]
    const expected = new Set([
      ...Object.entries(manifest.methods)
        .filter(([, item]) => ["export", "delete", "admin"].includes(item.class))
        .map(([name]) => name),
      ...nonLocalWrites,
    ])
    for (const [name, item] of Object.entries(manifest.methods)) {
      expect(item.effect, name).toBe(expected.has(name) ? "ask" : undefined)
    }
    expect(expected.has("mcp:render_frame")).toBe(true)
    expect(expected.has("mcp:session_shutdown")).toBe(true)
    expect(expected.has("mcp:script_run")).toBe(true)
    expect(expected.has("mcp:task")).toBe(true)
    expect(manifest.methods["mcp:camera_fit"]?.effect).toBeUndefined()
    expect(manifest.methods["mcp:session_reset"]?.effect).toBeUndefined()
  })

  test("derives access rules for every access level from the method classes and ask effects", () => {
    expect(manifest.plugin.localMachine).toBe(true)
    for (const level of ACCESS_LEVELS) {
      const rules = rulesFor(manifest, level)
      for (const [name, item] of Object.entries(manifest.methods)) {
        const forced = ["send", "share", "delete", "admin"].includes(item.class)
        const expected = item.class === "read" || level === "all" ? (forced ? "ask" : "allow") : level === "ask-changes" ? "ask" : "deny"
        const action = name.startsWith("mcp:") ? `baku_${name.slice(4)}` : `baku.${name}`
        expect(evaluate(rules, action, "*"), `${level} ${action}`).toBe(expected)
      }
    }
  })

  test("summary and namespace stay within the fixed context budgets", () => {
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(300)
    expect(fixture.namespace).toBe(manifest.plugin.summary)
    expect(fixture.namespace.length).toBeLessThanOrEqual(400)
  })

  test("declares single-line descriptions and exact empty inputs for plugin tools", () => {
    for (const [name, item] of Object.entries(manifest.methods)) {
      if (name.startsWith("mcp:")) continue
      expect(item.description, name).toBeTruthy()
      expect(item.description!.length, name).toBeLessThanOrEqual(300)
      expect(item.description, name).not.toMatch(/[\r\n]/)
      expect(item.input, name).toEqual({ type: "object", properties: {}, additionalProperties: false })
    }
  })
})
