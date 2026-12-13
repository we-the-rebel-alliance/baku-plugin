# Access levels

| Method class | `all` | `ask-changes` | `read-only` | Examples |
|---|---|---|---|---|
| `read` | allow | allow | allow | `status`, `report`, `baku_scene_inspect`, `baku_camera_project`, `baku_job_wait` |
| `write` | allow | ask | deny | `baku_session_open`, `baku_session_reset`, `baku_session_save`, `baku_mesh_bmesh_ops`, `baku_bake_physics` |
| `export` | allow | ask | deny | `baku_render_frame`, `baku_render_contact_sheet`, `baku_render_sequence`, `baku_asset_export` |
| `delete` | allow | ask | deny | `baku_bake_clear`, `baku_session_shutdown` |
| `admin` | allow | ask | deny | `baku_script_run` |
