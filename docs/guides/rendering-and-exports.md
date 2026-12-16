# Rendering and exports

- **Stills:** `baku_render_frame` renders one frame (`scene`, `workbench`, `wireframe`, `eevee_fast`, `eevee_full`), compares against a `reference` image with alignment and lighting cues, and attaches the preview image (`attach: "full" | "small" | "none"`).
- **Contact sheets:** `baku_render_contact_sheet` tiles keyframes, marker-bound shots, or custom `views` into a grid image (with optional `alpha: true`) for fast review.
- **MP4 sequences:** `baku_render_sequence` renders a frame range and optionally encodes MP4 (with `--audio` muxing). For long renders, pass `background: true` and wait once with `baku_job_wait`.
- **Images:** `baku_image_save` writes an Image from `bpy.data.images` (such as a bake or generated buffer) using Blender's `Image.save_render`.
- **3D imports and exports:** `baku_asset_import` imports `.glb`/`.gltf` glTF 2.0 scenes; `baku_asset_export` exports glTF/GLB (with `gltf_compression`, `max_texture_edge`, and `budget` checks), USD, Alembic, OBJ, STL, and FBX (format is inferred from the path extension).
- **Physics and GPU fluids:** `baku_bake_physics` bakes rigid-body, cloth, fluid (`solver: "GPU"` and `gpu_fluid`, or Mantaflow), particle, point-cache, and Geometry Nodes simulations.
