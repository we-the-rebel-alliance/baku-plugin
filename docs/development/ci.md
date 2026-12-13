# CI

Every pull request runs `.github/workflows/ci.yml`:

- **`plugin`:** calls `we-the-rebel-alliance/.github` reusable plugin CI (`lint`, `typecheck`, committed `dist/` check, unit tests, `plugin-kit check`, `plugin-kit docs --check`, `mkdocs build --strict`, `actionlint`, and OpenCode install smoke test).
- **`suite`:** runs `npm run test:pack` and `npm run test:host` on Bun.
- **`brand`:** runs `node scripts/brand-guard.mjs`.
- **`ci`:** required branch-protection check aggregating all jobs.
