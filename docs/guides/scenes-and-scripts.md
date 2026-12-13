# Scenes and scripts

Baku runs one warm Blender 5.3 daemon per session name (`--session main` by default).

- Start a blank scene with `baku_session_reset` or load an existing `.blend` with `baku_session_open`.
- Edit in Psychoscript (sandboxed JavaScript `bpy` with `D` and `C`) via `baku_script_run`.
- Failed scripts roll back automatically to the scene state before the run.
- Use `baku_snapshot_save`, `baku_snapshot_diff`, and `baku_snapshot_restore` for explicit in-memory checkpoints.
- Use `baku_camera_project` and `baku_scene_overlaps` to measure pixel bounds, cropping, and collisions without waiting for a render.
