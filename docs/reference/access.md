# Access levels

| Method class | `all` | `ask-changes` | `read-only` | Examples |
|---|---|---|---|---|
| `read` | allow | allow | allow | `status`, `report`, `baku_scene_inspect`, `baku_camera_project`, `baku_job_wait` |
| `write` | allow | ask | deny | `baku_session_open`, `baku_session_reset`, `baku_session_save`, `baku_mesh_bmesh_ops`, `baku_bake_physics` |
| `export` | allow | ask | deny | `baku_render_frame`, `baku_render_contact_sheet`, `baku_render_sequence`, `baku_asset_export` |
| `delete` | allow | ask | deny | `baku_bake_clear`, `baku_session_shutdown` |
| `admin` | allow | ask | deny | `baku_script_run` |

Render, image and asset exports are class `export` because they write local files, even where the MCP server marks the
call read-only with respect to the scene. Baku is account-free; there are no account permissions to grant. Unknown MCP
tools that the plugin does not classify are reported by `report` and `/baku-status` and need a plugin update before use.

Baku opts into `plugin.localMachine: true`, so under `access: "all"` ordinary local work (`render_frame`, `script_run`,
`bake_clear` and every other local `write`, `export`, `delete` or `admin` tool) follows the person's own permission rules
and runs without a plugin-forced question. Only a `send`, `share` or spending tool would force a fresh question under
`all`; Baku declares no such tool. Under `ask-changes` every non-read method asks and under `read-only` it is denied. A
rejected or unanswered ask refuses the call before dispatch. Raw pass-through MCP writes have no durable plan or
single-use journal: under `ask-changes`, confirmation is per call; repeats are not automatic; and uncertain outcomes
must be reconciled with reads.
