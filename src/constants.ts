export const SERVER_NAME = "baku"
export const PINNED_VERSION = "0.6.0"

type PluginCode =
  | "SERVER_NOT_REGISTERED"
  | "BINARY_MISSING"
  | "BINARY_UNVERIFIED"
  | "UNSUPPORTED_PLATFORM"
  | "SYSTEM_LIBS_MISSING"
  | "DAEMON_UNAVAILABLE"
  | "STATUS_UNAVAILABLE"
  | "INSTALL_FAILED"

export const errorText = (code: PluginCode, message: string, nextStep: string) => `${code}: ${message} Next step: ${nextStep}`

export function bakuError(code: PluginCode, message: string, nextStep: string) {
  return Object.assign(new Error(errorText(code, message, nextStep)), { code, nextStep })
}
