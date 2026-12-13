import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const root = fileURLToPath(new URL("../../", import.meta.url))

describe("NOTICE and brand guard", () => {
  test("NOTICE attributes Baku GPL-3.0-or-later separation and inlined yaml", () => {
    const notice = readFileSync(join(root, "NOTICE"), "utf8")
    expect(notice).toContain("MIT licensed")
    expect(notice).toContain("GPL-3.0-or-later")
    expect(notice).toContain("`yaml` 2.9.1")
    expect(notice).toContain("`solid-js` 1.9.17")
  })
})
