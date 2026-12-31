# Rendering and exports

- **Stills:** `baku_render_frame` renders one frame, compares it with a `reference` image and attaches a preview (`attach: "full" | "small" | "none"`). Use `engine: "CYCLES"` and `device: "CPU"` without a GPU. The full `ba.render.frame` command also supports `bloom` and `isolate`.
- **Contact sheets:** `baku_render_contact_sheet` tiles keyframes or marker-bound shots into a grid image (with optional `alpha: true`). For custom `views` or `targets` with `stats_overlay`, use `ba.render.contact_sheet` in Psychoscript.
- **MP4 sequences:** `baku_render_sequence` renders a frame range and can encode MP4 with audio. Use `worker` on `ba.render.sequence` in Psychoscript to select a render worker. For a long MCP render, pass `background: true` and wait once with `baku_job_wait`. To cancel, use `baku_job_cancel` and confirm the outcome with `baku_job_wait`.
- **Local outputs:** renders, `baku_image_save` and `baku_asset_export` write local files, so they are class `export` even though they leave the scene unchanged. Keep their paths (and asset, script and session-save inputs) inside the workspace root; parent paths, outside paths and symlink escapes are refused. A failed render returns an error without leaving a partial output file.
- **Images, maps, and textures:** `baku_image_save` writes an image from `bpy.data.images`. Use `ba.image.save` for `raw: true` and 8/16/32 bit depth. `ba.bake.maps` bakes GPU cage texture maps (`normal`, `ao`, `curvature`, `cavity`, `thickness`, `height`, `position`, `bent_normal`). `ba.texture` projects and extracts PBR maps. Use `ba.image.stats` and `ba.image.diff` to check the results.
- **3D imports and exports:** `baku_asset_import` imports `.glb`/`.gltf` glTF 2.0 scenes; `baku_asset_export` (and `ba.export.glb` with mesh stats) exports glTF/GLB (with `gltf_compression`, `max_texture_edge`, and `budget` checks), USD, Alembic, OBJ, STL, and FBX (format is inferred from the path extension).

## Bake physics

For a scene with rigid bodies, pass the scene session ID to `baku_bake_physics`:

```json
{"session":"<session>","kind":"RIGIDBODY","frame_start":1,"frame_end":60}
```

Omit `solver` for automatic selection. A native rigid-body cache uses Bullet on the CPU. Check `solver`, `errors`
and `total_frames`, then inspect object transforms at several frames. `baku_bake_clear` with `kind: "RIGIDBODY"`
clears the shared world cache for all bodies. The direct tool also lists `CLOTH`, `FLUID`, `PARTICLE`, `POINT_CACHE`
and `GEONODES`. For fluids it supports Mantaflow or `solver: "GPU"` with `gpu_fluid`.

Baku 0.7.5 publishes a shorter input schema over MCP. Use `baku_ba_describe` with `command: "bake.physics"` and
`full: true` for the full command, including `SOFT_BODY`, `RIGID_BODY`, `rigid_preset` and explicit rigid solvers.
These options belong in `ba.bake.physics` inside an authorised `baku_script_run` call (admin permission). For example:

```js
return await ba.bake.physics({kind:"RIGIDBODY", solver:"BULLET", rigid_preset:"balanced", frame_start:1, frame_end:60})
```
