# Errors

Every error follows `CODE: What happened. Next step: What to do.`

## Contract codes

- `HOST_UNTESTED`: OpenCode is outside the plugin's tested releases; the plugin still starts and reports untested status. `allowUntestedHost` is ignored.
- `OPTIONS_INVALID`: plugin options fail schema validation.
- `PERMISSION_DENIED`: the person's access rules forbid or declined the call.
- `UNAVAILABLE`: the provider or host could not answer.

## Plugin status codes

- `SERVER_NOT_REGISTERED`: the `baku` MCP server could not be registered.
- `BINARY_MISSING`: the pinned `ba` binary is missing; run `/baku-install` or set `path`.
- `BINARY_UNVERIFIED`: `ba` or `ba-daemon` failed SHA-256 or file-mode checks.
- `UNSUPPORTED_PLATFORM`: no pinned Baku build exists for this OS/architecture; set `path`.
- `SYSTEM_LIBS_MISSING`: Linux lacks `zstd` or required X11/OpenGL client libraries (`libx11-6 libxext6 libsm6 libice6 libgl1`).
- `DAEMON_UNAVAILABLE`: `ba daemon list` or `session.ping` failed.
- `STATUS_UNAVAILABLE`: the status report could not be read.
- `INSTALL_FAILED`: downloading or unpacking the pinned Baku archive failed.
