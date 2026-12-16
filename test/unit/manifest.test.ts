import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { manifest } from "../../src/manifest.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const liveTools = JSON.parse(readFileSync(join(root, "test/fixtures/live-tools.json"), "utf8")) as { tools: { name: string }[] }

describe("manifest", () => {
  test("validates cleanly under plugin-contract", () => {
    const checked = checkManifest(pkg.capabilities)
    expect(checked.ok).toBe(true)
    expect(manifest.plugin.name).toBe("baku")
    expect(manifest.accounts).toBeUndefined()
    expect(manifest.sources).toEqual([])
    expect(manifest.actions).toEqual([])
  })

  test("classifies every live ba mcp tool", () => {
    for (const tool of liveTools.tools) {
      expect(manifest.methods[`mcp:${tool.name}`], tool.name).toBeDefined()
    }
    const mcpNames = Object.keys(manifest.methods)
      .filter((name) => name.startsWith("mcp:"))
      .map((name) => name.slice(4))
      .sort()
    const liveNames = liveTools.tools.map((tool) => tool.name).sort()
    expect(mcpNames).toEqual(liveNames)
    expect(manifest.methods["mcp:script_run"]?.class).toBe("admin")
    expect(manifest.methods["mcp:render_frame"]?.class).toBe("export")
    expect(manifest.methods["mcp:asset_export"]?.class).toBe("export")
    expect(manifest.methods["mcp:asset_import"]?.class).toBe("write")
    expect(manifest.methods["mcp:image_save"]?.class).toBe("export")
    expect(manifest.methods["mcp:session_shutdown"]?.class).toBe("delete")
    expect(manifest.methods["mcp:bake_clear"]?.class).toBe("delete")
    expect(manifest.methods["mcp:scene_inspect"]?.class).toBe("read")
    expect(manifest.methods["mcp:session_list"]?.class).toBe("read")
    expect(manifest.methods["mcp:wait"]?.class).toBe("read")
    expect(manifest.methods["mcp:task"]?.class).toBe("write")
    expect(manifest.methods["mcp:put"]?.class).toBe("write")
  })

  test("summary stays within the 300-char manifest cap", () => {
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(300)
  })
})
