# Configuration

Configure options under `baku-plugin` in `opencode.json`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much Baku's tools may do without asking: everything, ask before changes, or reads only. |
| `allowUntestedHost` | boolean | `false` | Ignored. The beta targets OpenCode 2.6.7; untested releases start and report untested status. |
| `path` | string | none | A ba binary to run instead of the pinned release. Reported unverified unless its digest matches the pin. |
| `verifyBinary` | boolean | `true` | Check the pinned ba and ba-daemon SHA-256 digests before running them. |
| `installDir` | string | none | Directory where the pinned Baku runtime is cached. Defaults to the user cache directory. |
| `session` | string | `"main"` | Default Baku session name for legacy MCP clients and status probes; pass the session from baku_session_open or baku_session_reset to scene tools. |
| `runtimeDir` | string | none | Runtime directory passed to ba mcp as BAKU_RUNTIME_DIR for daemon sockets and state. |
| `noOutputSchema` | boolean | `false` | Pass --no-output-schema to ba mcp to trim tools/list size. |
<!-- /generated:configuration -->

## Example

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/baku-plugin#v0.0.0-beta.2",
      "options": {
        "access": "all",
        "session": "main"
      }
    }
  ]
}
```
