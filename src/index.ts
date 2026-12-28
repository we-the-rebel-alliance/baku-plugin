import { Plugin } from "@opencode/plugin"
import { createQuietSurface, type QuietSurface } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, type HostRegistration, register } from "@we-the-rebel-alliance/plugin-contract/register"
import { registerDoctorCommand, registerInstallCommand, registerStatusCommand, registerStopDaemonsCommand } from "./commands.js"
import { createHandlers } from "./handlers/index.js"
import { manifest, packageVersion } from "./manifest.js"
import { parseOptions } from "./options.js"
import { createProvider } from "./provider/index.js"
import { readSkills, registerSkills } from "./skills.js"

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(ctx, hostRegister?: HostRegistration["register"]) {
    assertHost(ctx, manifest)
    const skills = readSkills()
    const parsed = parseOptions(ctx.options)
    const provider = await createProvider(ctx, manifest, parsed)
    let registration: Awaited<ReturnType<typeof register>> | undefined
    let skillSurface: QuietSurface | undefined
    let statusCmd: Awaited<ReturnType<typeof registerStatusCommand>> | undefined
    let doctorCmd: Awaited<ReturnType<typeof registerDoctorCommand>> | undefined
    let installCmd: Awaited<ReturnType<typeof registerInstallCommand>> | undefined
    let stopCmd: Awaited<ReturnType<typeof registerStopDaemonsCommand>> | undefined
    const dispose = async () => {
      await stopCmd?.dispose().catch(() => undefined)
      await installCmd?.dispose().catch(() => undefined)
      await doctorCmd?.dispose().catch(() => undefined)
      await statusCmd?.dispose().catch(() => undefined)
      await skillSurface?.dispose().catch(() => undefined)
      await registration?.dispose().catch(() => undefined)
      await provider.dispose().catch(() => undefined)
    }
    try {
      const handlers = createHandlers({
        manifest,
        version: packageVersion,
        hostVersion: ctx.app.version,
        report: provider.report,
      })
      const available = provider.isAvailable()
      // Tools and namespace stay registered so plugin-contract v0.0.0-beta.7 T1.doors/T1.policies checks and
      // tools.baku.status/report remain usable; the skill stays quiet until a local ba binary or adopted server exists.
      registration = await (hostRegister ?? register)(ctx, manifest, handlers, {
        localMachine: true,
        telemetry: { version: packageVersion },
      })
      skillSurface = await createQuietSurface({
        connected: available,
        register: async () => {
          const registered = await registerSkills(ctx, skills)
          return () => registered.dispose()
        },
      })
      const syncSurface = async () => {
        await skillSurface?.setConnected(provider.isAvailable())
      }
      statusCmd = await registerStatusCommand(ctx, manifest, provider)
      doctorCmd = await registerDoctorCommand(ctx, provider)
      installCmd = await registerInstallCommand(ctx, provider, syncSurface)
      stopCmd = await registerStopDaemonsCommand(ctx, provider)

      return dispose
    } catch (error) {
      await dispose()
      throw error
    }
  },
})
