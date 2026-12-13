# Quick start

1. Start OpenCode with `baku-plugin` enabled.
2. Run `/baku-status` or `/baku-doctor` to confirm the binary SHA-256 verification and GPU/CPU backend.
3. Ask the agent to build, inspect, or render a 3D scene. The agent starts with `baku_session_reset` or `baku_session_open` (passing the returned `session` ID to later tools), writes Psychoscript via `baku_script_run` (optionally with `post` for inline inspect/preview/checkpoint), checks framing with `baku_camera_project`, and returns rendered previews.
4. Run `/baku-stop-daemons` (or ask the agent to call `baku_session_shutdown`) when finished so idle Blender sessions release memory and GPU/parked slots.
