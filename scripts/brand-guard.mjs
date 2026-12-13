import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("..", import.meta.url))
const WORDS = [
  ["jel", "ly"],
  ["to", "qan"],
  ["ru", "ne"],
].map(([first, second]) => `${first}${second}`)
const FORBIDDEN = new RegExp(`\\b(?:${WORDS.join("|")})\\b`, "i")
const SKIP = new Set([".git", "node_modules", "dist", "site", "release", ".venv", ".cache"])
const SKIP_FILES = new Set(["package-lock.json"])
const TEXT = /\.(?:md|ts|mjs|js|json|ya?ml|txt|css|html|sh)$/

function filesUnder(dir) {
  const found = []
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) found.push(...filesUnder(path))
    else if (TEXT.test(entry) && !SKIP_FILES.has(entry)) found.push(path)
  }
  return found
}

export function brandFindings(root = ROOT) {
  const findings = []
  for (const path of filesUnder(root)) {
    const name = relative(root, path)
    const inPath = FORBIDDEN.exec(name)
    if (inPath !== null) findings.push(`${name}: its path carries ${inPath[0]}`)
    let text
    try {
      text = readFileSync(path, "utf8")
    } catch {
      continue
    }
    if (text.includes("\u0000")) continue
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      const match = FORBIDDEN.exec(line)
      if (match !== null) findings.push(`${name}:${index + 1}: ${match[0]}`)
    }
  }
  return findings
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const findings = brandFindings()
  if (findings.length > 0) {
    for (const finding of findings) console.error(finding)
    console.error(`brand: ${findings.length} finding${findings.length === 1 ? "" : "s"}`)
    process.exitCode = 1
  } else {
    console.log("brand: ok")
  }
}
