#!/usr/bin/env node
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const liveTools = JSON.parse(readFileSync(join(here, "live-tools.json"), "utf8")).tools
const args = process.argv.slice(2)

if (args.includes("--version") || args.length === 0) {
  process.stdout.write("ba 0.7.2 (fixture)\n")
  process.exit(0)
}

if (args[0] === "daemon" && args[1] === "list") {
  process.stdout.write(`${JSON.stringify({ count: 0, sessions: [] })}\n`)
  process.exit(0)
}

if (args[0] === "daemon" && args[1] === "stop") {
  process.stdout.write(`${JSON.stringify({ stopped: 0 })}\n`)
  process.exit(0)
}

if (args.includes("session.ping")) {
  process.stdout.write(
    `${JSON.stringify({
      error: { code: "CONNECTION_ERROR", message: "session is not running (and --no-start was passed)", retryable: true },
      ok: false,
    })}\n`,
  )
  process.exit(1)
}

if (args.includes("mcp")) {
  const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
  const tools = liveTools.map((entry) => ({
    name: entry.name,
    description: `Fake ${entry.name}`,
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: entry.readOnly, openWorldHint: false },
  }))
  let stateless = false
  let buffer = ""
  process.stdin.setEncoding("utf8")
  process.stdin.on("data", (chunk) => {
    buffer += chunk
    let idx = buffer.indexOf("\n")
    while (idx !== -1) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) {
        idx = buffer.indexOf("\n")
        continue
      }
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        idx = buffer.indexOf("\n")
        continue
      }
      if (msg.method === "server/discover") {
        stateless = true
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            supportedVersions: ["2026-07-28", "2025-11-25"],
            capabilities: { tools: {} },
            _meta: { "io.modelcontextprotocol/serverInfo": { name: "baku", version: "0.7.2" } },
            instructions: "Fake Baku stateless MCP server for tests.",
            resultType: "complete",
            ttlMs: 0,
            cacheScope: "private",
          },
        })
      } else if (msg.method === "initialize") {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: msg.params?.protocolVersion ?? "2025-11-25",
            capabilities: { tools: {} },
            serverInfo: { name: "baku", version: "0.7.2" },
            instructions: "Fake Baku MCP server for tests.",
          },
        })
      } else if (msg.method === "notifications/initialized") {
        // notification
      } else if (msg.method === "tools/list") {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools,
            ...(stateless ? { resultType: "complete", ttlMs: 0, cacheScope: "private" } : {}),
          },
        })
      } else if (msg.method === "tools/call") {
        const name = msg.params?.name ?? ""
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ tool: name, args: msg.params?.arguments ?? {} }) }],
            structuredContent: { tool: name, args: msg.params?.arguments ?? {} },
            ...(stateless ? { resultType: "complete" } : {}),
          },
        })
      } else if (msg.method === "ping") {
        send({ jsonrpc: "2.0", id: msg.id, result: stateless ? { resultType: "complete" } : {} })
      } else if (msg.id !== undefined) {
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } })
      }
      idx = buffer.indexOf("\n")
    }
  })
  process.stdin.on("end", () => process.exit(0))
} else {
  process.stderr.write(`fake-baku: unsupported ${args.join(" ")}\n`)
  process.exit(2)
}
