# Follow-up Notes

## 1. Root Directory Evaluation

> **Request:** why there are so many files in the root directory of this project? is that a normal thing for other popular project? I think not, but I might just be wrong, since I don't have enough samples. Can you evaluate?

### Current layout

The [project layout](../README.md#project-layout) has 21 visible entries after both applications have been built and local reports and packages are present. The earlier layout had 32. These figures exclude hidden files and directories.

| Category | Count | Entries |
|---|---:|---|
| Local outputs, dependencies and reviews | 5 | `node_modules/`, `target/`, `dist/`, `artifacts/`, `reports/` |
| Rust and Tauri | 5 | `Cargo.toml`, `Cargo.lock`, `crates/`, `src-tauri/`, `fuzz/` |
| Frontend | 5 | `package.json`, `package-lock.json`, `tsconfig.json`, `index.html`, `src/` |
| Container | 1 | `docker-compose.yml` |
| Documentation, tests and automation | 5 | `README.md`, `LICENSE`, `docs/`, `tests/`, `tools/` |

### Comparison with Popular Projects

- **Pure Rust / Go / Python repos (~8–15 tracked root entries):** Much leaner because `Cargo.toml`, Go tooling, and `pyproject.toml` centralize tool configuration.
- **Popular JS/TS & polyglot apps (~25–45 tracked root entries):** Root config sprawl is common (e.g., VS Code, Next.js, Tauri, Vite, Excalidraw) because JS tools auto-discover separate config files in the project root.
- **Why this repo sits near the upper end:**
  1. **Dual ecosystems** (Rust/Cargo + Node/TypeScript).
  2. **Dual build targets** (Tauri desktop + browser WASM).
  3. **Extensive QA tooling** (unit, desktop E2E, web E2E, coverage, mutation testing, fuzzing, reference scripts).

### Cleanup decisions

- Desktop and web entry points live in `src/desktop/` and `src/web/`. Both use the shared editor in `src/`.
- Frontend tests share `tests/`, with separate desktop and browser E2E suites.
- The five tool configurations live in `tools/config/`. npm scripts select the configs explicitly. Prettier settings live in `package.json`.
- The two builds use `dist/desktop/` and `dist/web/`. Generated test reports and staged packages live in `artifacts/`. Retained reviews stay in `reports/` so existing bookmarks keep working.
- Icon sources and the gallery moved to [artwork](artwork/README.md).
- Keep `docker-compose.yml` at the root so standard Docker Compose commands and the dev container continue to work.

---

## 2. Tools Directory Review & JS vs. TS Tooling

> **Requests:** Explain what all the scripts in `tools/` do. Also clarify what `.mjs` files are, whether they only contain JS, whether TypeScript can be used for tooling, and whether JS or TS tooling is more popular nowadays.

### `tools/` Directory Overview (10 Scripts)

All scripts in `tools/` are standalone Node.js helper scripts with zero extra dependencies:

- **Build & Release**
  - `desktop.mjs` (`npm run build:desktop`) — Wraps `tauri build`; on Linux, builds without bundling first and then runs `tauri bundle` using `src-tauri/linux-bundle.json` (`deb,rpm` by default) to avoid Debian package naming issues.
  - `get-version.mjs` (CI: `.github/workflows/release.yml`) — Checks that the version matches across `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `crates/demonsave-core/Cargo.toml`, and `crates/demonsave-wasm/Cargo.toml`, then prints it.
  - `release-plan.mjs` (CI: `.github/workflows/release.yml`) — Validates GitHub trigger (`push` vs `workflow_dispatch`), ref/tag (`refs/tags/v<version>`), and `RELEASE_MODE` (`test` vs `release`), outputting `version` and `draft` for downstream jobs.
- **Fuzzing**
  - `corpus.mjs` (`node tools/corpus.mjs`) — Seeds `fuzz/corpus/<target>/` from `crates/test-support/{encrypted,plain}.json.gz` (plus shape IDs for `saveapi`).
  - `smoke.mjs` (`npm run fuzz:smoke`) — Runs each compiled debug fuzz binary in `fuzz/target/debug/` for 25 runs (`-runs=25`).
- **Coverage Gate**
  - `check-coverage.mjs` (`npm run coverage:rust`) — Reads `target/core-coverage.json` (`cargo llvm-cov`) and fails if any `demonsave-core` file drops below 95% line or function coverage.
- **Mutation testing**
  - `mutation.mjs` (`npm run mutation:ts` and `npm run mutation:rust`) runs Stryker or cargo-mutants and [retains two report generations](testing.md#mutation-testing) per runner.
- **Legacy Reference Parity Checks** (optional; target `DEMONSAVE_REFERENCE`, default `../DemonSave-PS3`)
  - `baseline.mjs` (`npm run legacy:baseline`) — Runs Jest + Rust tests in the original repo and checks 1-to-1 coverage against `docs/test-migration.csv`.
  - `compare.mjs` (`npm run legacy:compare`) — Cross-checks plaintext and encrypted save output from Rust `demonsave-core` against the legacy JS parser (slot models, PFD hashes, and exact byte diffs).
  - `ui-reference.mjs` (`npm run legacy:ui`) — Launches the legacy web app and new `dist/desktop/` build (via Rust `ui_driver`) side by side in Playwright Chromium, comparing item menus/upgrade paths, all control values across slots, and 53 pixel-by-pixel screenshots (light & dark themes).

### `.mjs` Files & JS vs. TS Tooling

- **What `.mjs` is:** Module JavaScript (ECMAScript Module / ESM). It always forces Node.js to parse the file as ESM (`import`/`export`, top-level `await`) regardless of `package.json`'s `"type"` field.
- **JS only:** `.mjs` contains plain JavaScript only (no TS type syntax, though JSDoc types are allowed).
- **Can we use TS in tooling?** Yes. Node 22.18+ / **Node 24 LTS** natively executes `.ts` / `.mts` files via built-in type stripping with zero `npm install` or external runner (as long as only erasable TS syntax is used). This repo already targets Node 24 in CI (`release.yml`) and uses Node 24's `import.meta.main` in `release-plan.mjs`.
- **JS vs. TS popularity today:**
  - **Config files** (`vite.web.config.ts`, `vitest.config.ts`, `playwright.desktop.config.ts`, `playwright.web.config.ts`): TypeScript is standard in TS repos.
  - **Small standalone CI/build scripts (`tools/`, `scripts/`):** Plain `.mjs`/`.js` is still slightly more common for broad Node-version compatibility and zero setup, though **TS tooling is rapidly becoming the norm** for Node 24+ projects and larger scripts.

### Follow-up Ideas

- [ ] Decide whether to keep `tools/` as zero-overhead `.mjs` or migrate `tools/*.mjs` → `.ts` and include `"tools"` in `tsconfig.json` for `tsc --noEmit` checking (especially helpful for larger scripts like `ui-reference.mjs`).
- [ ] Decide whether the three legacy migration scripts (`baseline.mjs`, `compare.mjs`, `ui-reference.mjs`) and `docs/test-migration.csv` are still needed long-term once migration from `../DemonSave-PS3` is complete.

