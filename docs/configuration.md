# Configuration

Configure options under `baku-plugin` in `opencode.json`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much Baku's tools may do without asking: everything, ask before changes, or reads only. |
| `allowUntestedHost` | boolean | `false` | Start on an OpenCode release outside the tested range. |
| `path` | string | none | A ba binary to run instead of the pinned release. Reported unverified unless its digest matches the pin. |
| `verifyBinary` | boolean | `true` | Check the pinned ba and ba-daemon SHA-256 digests before running them. |
| `installDir` | string | none | Directory where the pinned Baku runtime is cached. Defaults to the user cache directory. |
| `session` | string | `"main"` | Default Baku session name for legacy MCP clients and status probes (OpenCode 2.6.4 uses per-call session IDs). |
| `runtimeDir` | string | none | Runtime directory passed to ba mcp as BAKU_RUNTIME_DIR for daemon sockets and state. |
| `noOutputSchema` | boolean | `false` | Pass --no-output-schema to ba mcp to trim tools/list size. |
<!-- /generated:configuration -->

## Example

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/baku-plugin#v0.0.6",
      "options": {
        "access": "all",
        "session": "main"
      }
    }
  ]
}
```
