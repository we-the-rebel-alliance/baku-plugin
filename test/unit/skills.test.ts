import { describe, expect, test } from "vitest"
import { readSkills, registerSkills } from "../../src/skills.js"

describe("skills", () => {
  test("reads skills/baku/SKILL.md and registers it", async () => {
    const skills = readSkills()
    expect(skills.map((s) => s.id)).toEqual(["baku"])
    expect(skills[0]!.description.length).toBeLessThanOrEqual(300)
    expect(skills[0]!.description.trim()).not.toContain("\n")
    expect(skills[0]!.content).toContain("no sign-in")
    expect(skills[0]!.content).toContain("baku_job_cancel")
    expect(skills[0]!.content).toContain("workspace")
    const added: string[] = []
    await registerSkills(
      {
        skill: {
          transform: async (fn: (editor: { add(s: { id: string }): void }) => void) => {
            fn({ add: (s) => added.push(s.id) })
            return { dispose: async () => undefined }
          },
        },
      } as never,
      skills,
    )
    expect(added).toEqual(["baku"])
  })
})
