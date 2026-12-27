import { readFileSync } from "node:fs"
import { join } from "node:path"
import { checkPlugin, loadConformance, syntheticProviderFixture } from "@we-the-rebel-alliance/plugin-contract/kit"

const root = process.cwd()
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const methods = pkg.capabilities.methods
const tools = Object.keys(methods)
  .filter((name) => name.startsWith("mcp:"))
  .map((name) => ({ name: name.slice(4), mutating: methods[name].class !== "read" }))
const mutating = new Set(tools.filter((tool) => tool.mutating).map((tool) => tool.name))
const expectedEffects = Object.fromEntries(
  [...mutating].map((name) => [
    `mcp:${name}`,
    {
      operation: `baku.${name}`,
      account: "default",
      target: name,
      state: { path: ["mutations", name], after: "changed" },
    },
  ]),
)
const fixture = syntheticProviderFixture({
  plugin: pkg.capabilities.plugin.name,
  state: { mutations: {} },
  expectedEffects,
  mcp: {
    tools,
    call(call, context) {
      if (mutating.has(call.tool)) {
        context.state.mutations[call.tool] = "changed"
        context.recordEffect({ operation: `baku.${call.tool}`, target: call.tool })
      }
      return { tool: call.tool, status: "ok" }
    },
  },
})
const context = {
  dir: root,
  io: { stdout: (text) => process.stdout.write(text), stderr: (text) => process.stderr.write(text) },
  conformance: () => loadConformance(),
  git: async () => ({ code: 1, stdout: "", stderr: "" }),
  now: () => new Date(),
  json: false,
}
const findings = await checkPlugin(context, { fixture })
const errors = findings.filter((finding) => finding.level === "error")
for (const finding of findings) console.error(`${finding.id} ${finding.path ?? ""}: ${finding.message}`)
console.log(
  `contract check: ${errors.length === 0 ? "ok" : "failed"} (${errors.length} errors, ${findings.length - errors.length} warnings, trusted synthetic provider fixture)`,
)
process.exitCode = errors.length === 0 ? 0 : 1
