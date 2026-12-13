import { describe, expect, test } from "vitest"
import { brandFindings } from "../../scripts/brand-guard.mjs"

describe("brand guard", () => {
  test("finds zero forbidden brand names across repository", () => {
    expect(brandFindings()).toEqual([])
  })
})
