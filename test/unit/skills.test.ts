import { describe, expect, test } from "vitest"
import { createQuietSurface } from "@we-the-rebel-alliance/plugin-contract/accounts"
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

  test("stays quiet behind createQuietSurface until connected, then disposes cleanly", async () => {
    const skills = readSkills()
    const added: string[] = []
    let disposed = 0
    const surface = await createQuietSurface({
      connected: false,
      register: async () => {
        const reg = await registerSkills(
          {
            skill: {
              transform: async (fn: (editor: { add(s: { id: string }): void }) => void) => {
                fn({ add: (s) => added.push(s.id) })
                return {
                  dispose: async () => {
                    disposed += 1
                  },
                }
              },
            },
          } as never,
          skills,
        )
        return () => reg.dispose()
      },
    })
    expect(surface.active).toBe(false)
    expect(added).toEqual([])
    expect(disposed).toBe(0)

    await surface.setConnected(true)
    expect(surface.active).toBe(true)
    expect(added).toEqual(["baku"])
    expect(disposed).toBe(0)

    await surface.setConnected(false)
    expect(surface.active).toBe(false)
    expect(disposed).toBe(1)

    await surface.setConnected(true)
    await surface.dispose()
    expect(surface.active).toBe(false)
    expect(disposed).toBe(2)
  })
})
