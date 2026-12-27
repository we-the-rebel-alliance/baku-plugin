# Capabilities

`baku-plugin` registers `status` and `report` directly through `plugin-contract/register` and passes Baku's 41 non-colliding `ba mcp` tools through under the `baku` MCP server namespace (the MCP task-board `status` tool is shadowed by the plugin's contract `status` method).

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `report` | read | none | none |
| `mcp:ba_describe` | read | none | none |
| `mcp:session_list` | read | none | none |
| `mcp:session_ping` | read | none | none |
| `mcp:session_info` | read | none | none |
| `mcp:session_open` | write | none | none |
| `mcp:session_reset` | write | none | none |
| `mcp:session_save` | write | none | none |
| `mcp:session_shutdown` | delete | none | none |
| `mcp:scene_inspect` | read | none | none |
| `mcp:scene_object_inspect` | read | none | none |
| `mcp:scene_overlaps` | read | none | none |
| `mcp:scene_validate` | read | none | none |
| `mcp:camera_project` | read | none | none |
| `mcp:camera_fit` | write | none | none |
| `mcp:mesh_bmesh_ops` | write | none | none |
| `mcp:snapshot_save` | write | none | none |
| `mcp:snapshot_restore` | write | none | none |
| `mcp:snapshot_diff` | read | none | none |
| `mcp:script_run` | admin | none | none |
| `mcp:render_frame` | export | none | none |
| `mcp:render_contact_sheet` | export | none | none |
| `mcp:render_sequence` | export | none | none |
| `mcp:bake_physics` | write | none | none |
| `mcp:bake_clear` | delete | none | none |
| `mcp:asset_library` | read | none | none |
| `mcp:asset_load` | write | none | none |
| `mcp:asset_catalog` | write | none | none |
| `mcp:asset_export` | export | none | none |
| `mcp:asset_import` | write | none | none |
| `mcp:image_save` | export | none | none |
| `mcp:schema_search` | read | none | none |
| `mcp:schema_describe` | read | none | none |
| `mcp:config_get` | read | none | none |
| `mcp:config_set` | write | none | none |
| `mcp:job_list` | read | none | none |
| `mcp:job_status` | read | none | none |
| `mcp:job_wait` | read | none | none |
| `mcp:job_cancel` | write | none | none |
| `mcp:task` | write | none | none |
| `mcp:put` | write | none | none |
| `mcp:wait` | read | none | none |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|

### Actions

None.

### Bus events

None.
<!-- /generated:capabilities -->
