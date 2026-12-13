# Quick start

1. Start OpenCode with `baku-plugin` enabled.
2. Run `/baku-status` or `/baku-doctor` to confirm the binary SHA-256 verification and GPU/CPU backend.
3. Ask the agent to build, inspect, or render a 3D scene. The agent uses `baku_session_reset` or `baku_session_open`, writes Psychoscript via `baku_script_run`, checks framing with `baku_camera_project`, and returns rendered previews.
4. Run `/baku-stop-daemons` (or ask the agent to call `baku_session_shutdown`) when finished so idle Blender daemons release memory.
