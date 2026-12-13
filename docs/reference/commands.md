# Slash commands and TUI

- `/baku-status` — prints the full Baku status report and any missing agent permission rules.
- `/baku-doctor` — checks binary verification, Linux shared libraries, running daemons, and GPU vs CPU rendering state.
- `/baku-install` — downloads and SHA-256 verifies the pinned Baku `0.5.1` release into the local cache.
- `/baku-stop-daemons` — stops all running Baku Blender daemons (`ba daemon stop --all`).
- `/baku` (TUI) — opens an interactive status dialog (`r` to refresh, `Esc` to close).
