# Rendering and exports

- **Stills:** `baku_render_frame` renders one frame and attaches the preview image.
- **Contact sheets:** `baku_render_contact_sheet` tiles keyframes or marker-bound shots into a single grid image for fast review.
- **MP4 sequences:** `baku_render_sequence` renders a frame range and optionally encodes MP4 (with `--audio` muxing). For long renders, pass `background: true` and wait once with `baku_job_wait`.
- **3D exports:** `baku_asset_export` exports glTF/GLB, USD, Alembic, OBJ, STL, and FBX.
- **Physics:** `baku_bake_physics` bakes rigid-body, cloth, fluid, particle, point-cache, and Geometry Nodes simulations.
