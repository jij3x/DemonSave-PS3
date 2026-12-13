# Testing and release guide

Run `npm ci` and install the desktop build requirements in the [README](../README.md). Add the following tools for a full local check.

```sh
rustup component add rustfmt clippy llvm-tools-preview
rustup target add wasm32-unknown-unknown
cargo install cargo-llvm-cov --locked
npx playwright install --with-deps chromium
npm run ci
```

## What runs

| Command | Scope |
| --- | --- |
| `npm run format:check` and `npm run lint` | Prettier, rustfmt, strict TypeScript and Clippy |
| `npm run test:rust` | Workspace tests, including the native filesystem adapter and deterministic fuzz regressions |
| `npm run coverage:rust` | LLVM coverage for the core with a 95% line and function floor per reported file |
| `npm run coverage:ts` | Vitest and Testing Library with 90% lines, statements and functions and 85% branches |
| `npm run test:e2e:desktop` | Playwright Chromium at 1024 × 768 in light mode and 1440 × 960 in dark mode |
| `npm run test:e2e:web` | Build and serve `dist/web/` on port 4174, then run Chromium against the production worker and WASM |
| `npm run fuzz:smoke` | Seed each of 12 libFuzzer targets and run 25 iterations each on stable Rust |

The desktop Playwright suite substitutes a process bridge for Tauri. Global setup builds the Rust driver once and passes Cargo’s reported executable path to the tests. This keeps compilation outside the UI timeouts. The Rust driver opens synthetic data, applies edits, generates encrypted bytes, reopens the output and creates ZIPs in memory. The desktop and web suites both check that a rejected fractional stat reaches the status bar with the `invalidEdit` code, then correct the value and save it. The desktop tests capture screenshots under `artifacts/playwright/desktop/`. Native pickers and the desktop webview require a separate manual check. Use a disposable copy to check open, edit, save, reopen, export, cancellation, discard on quit and external file changes.

The web suite requires the Rust WASM target, Playwright Chromium and `unzip` on PATH. It tests directory input, dropped files, ZIP download and reopening, in-place encryption changes, cancellation, optional ZIP contents, narrow layouts, conflicts and rollback after a locked file in a 64 MiB folder. It also verifies worker termination on Close and opens a synthetic 500-row storage category. That test checks bounded row counts, on-demand menus, focused edits during scrolling, pending rows across tabs and saved values after reopening. The writable tests substitute Chromium origin-private storage handles for the operating system pickers. The browser performs real file reads and writes. All fixtures are disposable. To check the native permission dialogs manually, run `npm run web` and open a backup copy in a desktop Chromium browser.

Run `cargo test -p demonsave-core` for just the portable core or `npm test` for the UI. The Rust tests use compressed reference fixtures and a separate expected catalog in `crates/test-support/`. Regenerate the smaller UI fixture after intentional model changes with the following command.

```sh
cargo run -q -p demonsave-core --example reference > tests/fixtures/sample.json
```

### Test files and outputs

Vitest uses `tests/unit/` and shared data in `tests/fixtures/`. Playwright runs `tests/e2e/desktop/` and `tests/e2e/web/` independently, with per-test files under `artifacts/playwright/desktop/` and `artifacts/playwright/web/`. Rust tests stay with their crates.

Open `artifacts/coverage/index.html` for TypeScript coverage. The Rust coverage check reads `target/core-coverage.json`. Moving the browser code into `src/web/` leaves the TypeScript coverage and mutation scope unchanged. They cover the shared editor and desktop adapter. The web suite exercises the production browser bundle.

Use the npm scripts for configuration discovery. When running Vitest or Playwright directly, use `--config` with the corresponding file in `tools/config/`.

## Original test inventory

[The migration inventory](test-migration.csv) covers the 1,359 unit, 82 integration and 24 native test names in `jij3x/DemonSave-PS3` at `2d673d2`. It excludes MCP. It is a lookup by original test name. Successor references are grouped by area and include heuristic matches. They do not certify equivalence of every original assertion.

| Disposition | Count | Meaning |
| --- | ---: | --- |
| Grouped | 831 | The new suite exercises related behavior in shared scenarios or parameter loops. |
| Changed contract | 486 | The original implementation or UI contract changed. Review the indicated replacement area for the behavior of interest. |
| Superseded | 126 | The original helper or representation has been removed, such as base64 file IPC. |
| Web adapter | 22 | Browser picker, drag and drop, file access and download cases map to the web Playwright suite or the browser implementation. The inventory records changed behavior separately for individual cases. |

Three optional checks use the original project with its own npm dependencies installed. They default to `../DemonSave-PS3`. Set `DEMONSAVE_REFERENCE` to use another checkout. The standalone build and standard CI run independently.

- `npm run legacy:baseline` reruns the original Jest and Rust suites, builds the native reference in isolation and checks every passing name against the inventory. It checks the original implementation.
- `npm run legacy:compare` asks the original JavaScript editor to read the new Rust output. It compares all four character models, profile and account, checks encrypted hashes and compares plaintext bytes against the expected edits.
- `npm run legacy:ui` runs both interfaces in Chromium with network requests intercepted locally. It compares the ordered item menus and every upgrade mapping, visits each active panel and scrolls through long tables to check controls and equipment values for each slot, and compares 53 screenshots of the landing page and editor tabs. The comparison accounts for existing-only item IDs, the **DemonSave PS3** header and the neutral Warp prompt. It uses reduced motion. All other pixels must match. The comparison holds screenshots in memory.

For a local save, use `npm run legacy:ui -- "/path/to/save-folder"`. The original editor receives read-only files through a simulated picker. The new UI receives the Rust model. Use `DEMONSAVE_UI_FOLDER="/path/to/save-folder" npm run test:e2e:desktop` to run the edit scenarios with a four-slot unencrypted save that has room for new items. The driver reopens saved bytes in memory. The layout tests always use synthetic data. Treat any Playwright failure reports as private because they can include field values.

## Longer campaigns

Stable smoke checks exercise the harnesses without coverage guidance. CI runs nightly cargo-fuzz for 15 seconds per target. To investigate one target locally, choose a name from `fuzz/fuzz_targets/`.

```sh
rustup toolchain install nightly
cargo install cargo-fuzz --locked
node tools/corpus.mjs
cargo +nightly fuzz run saveapi -- -max_total_time=60
```

## Mutation testing

Run these optional campaigns separately from `npm run ci`. Install the Rust runner once with `cargo install cargo-mutants --locked`. The frontend runner comes with `npm ci`.

| Command | Most recent completed run | What to inspect |
| --- | --- | --- |
| `npm run mutation:ts` | `artifacts/mutation/frontend/latest/` | Open `mutation.html` or examine the mutants in `mutation.json` |
| `npm run mutation:rust` | `artifacts/mutation/rust/latest/` | Start with `missed.txt`, then follow the log and diff paths in `outcomes.json` |

Each command keeps its own two completed runs. After the first run, only `latest/` exists. The next run moves it to `previous/` and publishes the new results in `latest/`. Subsequent runs replace the oldest generation. Compare the same set of files and filters across runs. For example, compare the two HTML reports for surviving frontend mutations or run `diff -u artifacts/mutation/rust/{previous,latest}/missed.txt` in Bash.

Pass runner options after `--`. For example, `npm run mutation:ts -- --mutate src/hooks/status.ts` checks one file. A filtered run counts as a generation. `npm run mutation:ts -- --incremental` and `npm run mutation:rust -- --iterate` reuse results from their respective `latest/` directories. Use a full run for a complete score.

Completed runs with findings still rotate and return the runner's exit status. Failed baselines, interruptions, empty selections and listing commands preserve both generations. The wrapper stages each run in the suite's hidden `.staging/` directory and rejects a second simultaneous run of that suite. After a forced shutdown, confirm the runner has stopped and move any leftover staging directory aside for inspection before retrying. Direct tool invocations bypass the wrapper.

## CI and releases

CI checks the generated TypeScript contract, builds the desktop executable and web app, runs tests and coverage, exercises the dev container, and runs instrumented fuzzing. For local parity, run `npm run build`, `npm run gen:contracts`, review the generated changes and run `npm run build:desktop -- --no-bundle` in addition to the tests.

For a release, synchronize the versions in npm, the desktop, core and WASM Cargo manifests, the lockfiles and `src-tauri/tauri.conf.json`. Run `node tools/get-version.mjs` to check the application versions. The [Release workflow](../.github/workflows/release.yml) checks the version, ref and mode before building. It follows [GitHub's guidance on job permissions](https://docs.github.com/en/actions/tutorials/authenticate-with-github_token) with read-only access by default. Only the draft release job receives `contents: write`.

| Trigger | Result |
| --- | --- |
| Push a matching `v<version>` tag | Build and create a draft |
| Manual `test` on a branch or matching version tag | Stage artifacts only |
| Manual `release` on a matching version tag | Build and create a draft |
| Manual `release` on a branch or any run on a mismatched tag | Stop before building |

Run `npm test -- tests/unit/release.test.mjs` to check those decisions locally. Review and test the assets before publishing. In a packaged app, open a disposable save, check a character tooltip, edit the name, save and reopen it. Confirm that progress appears and that closing with a pending edit prompts for confirmation.
