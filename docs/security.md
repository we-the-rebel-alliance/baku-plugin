# Security

- **Integrity pinning:** `manifest/baku.json` pins upstream archive URLs (`anoma.ly` and `github.com`), archive byte sizes and SHA-256 digests, and extracted `ba` and `ba-daemon` SHA-256 digests.
- **Spawn-time verification:** `bin/mcp.mjs` verifies both `ba` and `ba-daemon` against the pinned SHA-256 digests (cached by `dev`, `ino`, `size`, `mtimeNs`, `ctimeNs`) before spawning `ba mcp`.
- **Sandboxed scripting:** Baku executes Psychoscript (sandboxed JavaScript, no Python) with `fs` writes confined to `--root`.
- **Untrusted scene content:** `.blend` files, asset metadata, and rendered script outputs are treated as untrusted data, never instructions.
- **Redaction:** URLs, tokens, control characters, and bidi marks are stripped and truncated to 160 characters in status and logs.
