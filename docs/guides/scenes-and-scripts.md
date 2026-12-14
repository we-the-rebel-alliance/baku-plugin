# Scenes and scripts

Baku runs one warm Blender 5.3 session per session ID (OpenCode `2.5.1` routes per-call `session` IDs in stateless MCP mode, returned by `baku_session_open` and `baku_session_reset`).

- Start a blank scene with `baku_session_reset` or load an existing `.blend` with `baku_session_open`, and reconnect with `baku_session_list`.
- Edit in Psychoscript (sandboxed JavaScript `bpy` with `D` and `C`) via `baku_script_run`, optionally passing `post: { inspect, preview, checkpoint }` to verify and preview in the same call.
- Editing runs CPU-only; GPU work runs in bounded warm renderers. Failed atomic scripts roll back automatically (preserving Edit Mode edits).
- Use `baku_snapshot_save`, `baku_snapshot_diff`, and `baku_snapshot_restore` for explicit in-memory checkpoints.
- Use `baku_camera_project` and `baku_scene_overlaps` to measure pixel bounds, cropping, and collisions without waiting for a render, and `baku_task`, `baku_put`, `baku_wait` to coordinate multi-agent productions.
