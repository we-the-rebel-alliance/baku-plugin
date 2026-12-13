# Installation

Install the plugin from its GitHub Release tag:

```sh
opencode plugin add github:we-the-rebel-alliance/baku-plugin#v0.0.0
```

## Supported platforms

Baku ships prebuilt releases for:

- **macOS on Apple silicon** (`darwin-arm64`) — Metal GPU EEVEE and GPU Cycles.
- **Linux x86_64** (`linux-x64-gnu`) — requires `zstd` plus `libx11-6`, `libxext6`, `libsm6`, `libice6`, and `libgl1`. Uses Vulkan/CUDA when a GPU is present, or CPU Cycles automatically when no GPU is available.

## Installing Baku

- Under `access: "all"` (default), the plugin reuses an existing `ba` matching `manifest/baku.json` or downloads and verifies the pinned release (`0.5.1`) on first setup.
- Under `access: "ask-changes"` or `"read-only"`, run `/baku-install` to download and verify Baku explicitly.
- To supply your own `ba` binary, set `options.path` in `opencode.json`.
