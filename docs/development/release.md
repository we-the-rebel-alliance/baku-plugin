# Release

An annotated tag `v<version>` on a green commit of `master` starts `.github/workflows/release.yml`, which calls `reusable-plugin-release.yml` to produce the npm tarball, `conformance.json`, and `SHA256SUMS` as GitHub Release assets. `v0.0.0-beta.2` is a beta release for OpenCode 2.6.7.
