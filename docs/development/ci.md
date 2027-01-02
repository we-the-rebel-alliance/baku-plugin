# CI

Every pull request runs `.github/workflows/ci.yml`:

- **`plugin`:** calls `we-the-rebel-alliance/.github` reusable plugin CI (`lint`, `typecheck`, the committed `dist/`
  check, the unit suite, `plugin-kit check`, `plugin-kit docs --check`, `mkdocs build --strict`, `actionlint`, and the
  OpenCode 2.6.7 install smoke test).
- **`suite`:** runs `npm run test:pack` and `npm run test:host` on Bun. It also checks the SHA-256 of the Linux
  archive and runs CPU Cycles and Bullet rigid-body tests with the pinned `ba` and `ba-daemon` over MCP.
- **`brand`:** runs `node scripts/brand-guard.mjs`.
- **`repo-check`:** runs the organisation's repository standards checker from `we-the-rebel-alliance/.github` through `reusable-repository-check-v2.yml` pinned at `9574e8f84a89706c8837fd6efa4919635d5bcb3a`, with the same `scripts_ref` and built-site asset and `llms.txt` checks.
- **`ci`:** required branch-protection check aggregating all jobs.

A push to `master` also runs `.github/workflows/docs.yml`, which builds the MkDocs Material site and publishes it to
GitHub Pages.
