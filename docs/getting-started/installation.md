# Installation

Install the plugin from its GitHub Release tag:

```sh
opencode plugin add github:we-the-rebel-alliance/baku-plugin#v0.0.0-beta.4
```

## Supported platforms

Baku ships prebuilt releases for:

- **macOS on Apple silicon** (`darwin-arm64`): Metal GPU EEVEE and GPU Cycles.
- **Linux x86_64** (`linux-x64-gnu`): requires `zstd` plus `libx11-6`, `libxext6`, `libsm6`, `libice6`, and `libgl1`. Uses Vulkan/CUDA (NVIDIA) or HIP (AMD) when a usable GPU is present, or CPU Cycles automatically when no GPU is available.
- **Windows x64** (`win32-x64`): requires built-in Windows 10/11 `tar.exe` for `.zip` extraction. Cycles runs on CUDA, OptiX, or CPU, and EEVEE runs on Vulkan.

## Installing Baku

- Node is not needed: the plugin uses Node on `PATH` when available, and otherwise starts its MCP wrapper with OpenCode's own runtime.
- Under `access: "all"` (default), the plugin reuses an existing `ba` matching `manifest/baku.json` or downloads and verifies the pinned release (`0.7.5`) on first setup.
- Under `access: "ask-changes"` or `"read-only"`, run `/baku-install` to download and verify Baku explicitly.
- To supply your own `ba` binary, set `options.path` in `opencode.json`.
