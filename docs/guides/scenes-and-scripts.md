# Scenes and scripts

Baku runs one warm Blender 5.3 session per session ID (OpenCode `2.6.7` passes each tool call's arguments, including the `session` returned by `baku_session_open` and `baku_session_reset`). A named session belongs to the task that opened it; an unknown session is refused instead of implicitly created. The plugin's `session` option only sets the default for legacy clients and status probes.

- Start a blank scene with `baku_session_reset` or load an existing `.blend` with `baku_session_open` (with `run_scripts: true` only when trusting file scripts), and reconnect with `baku_session_list`.
- Edit in Psychoscript (sandboxed JavaScript `bpy` with `D` and `C`) via `baku_script_run` (`code`, `path`, or `text` datablocks, plus `typescript: true` for erasable TypeScript), optionally passing `post: { inspect, save, preview, checkpoint, log }` to read back, copy, preview, checkpoint, and log in the same call, or `rollback: true` for temporary measurements.
- Inside `baku_script_run`, call `ba.mesh` (`sculpt_strokes`, `evaluate`, `remesh`, `boolean`, `decimate`, `from_buffers`, `compare`), `ba.spatial` (`clearance`, `section`), `ba.bulk.mesh_distance`, `ba.scene.lint`, and `ba.extensions.use` directly without extra MCP tools.
- Editing runs CPU-only; GPU work runs in bounded warm renderers and `wgpu` compute solvers. Failed atomic scripts roll back scene edits, `fs.write`, `fs.write_bytes`, and `baku_image_save` outputs automatically (preserving Edit Mode edits).
- Use `baku_snapshot_save`, `baku_snapshot_diff`, and `baku_snapshot_restore` for explicit in-memory checkpoints.
- Use `baku_camera_project`, `baku_scene_overlaps`, `ba.spatial.clearance`, and `baku_scene_validate` (with `targets` for support and light checks) to verify framing, collisions, and scene health before rendering, and `baku_task`, `baku_put`, `baku_wait` (plus `ba tasks add-batch` / `ba tasks ready`) to coordinate multi-agent productions.
