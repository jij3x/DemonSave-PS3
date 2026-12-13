# DemonSave PS3

A local editor for Demon's Souls PS3 save folders, including decrypted RPCS3 saves. The Tauri 2 desktop app and standalone web app share the React and TypeScript interface. The same Rust core handles the game catalog, character edits, save formats, encryption and ZIP export on both platforms.

## Run in a browser

Install Node.js 24 with npm and stable Rust with rustup. From the project root, run these commands once to install dependencies and start the production build.

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run web
```

Open [http://127.0.0.1:4173/](http://127.0.0.1:4173/). Keep the terminal running and press Ctrl+C to stop the server. The web app processes your save locally in a WebAssembly worker. It does not upload files or require Tauri, a backend service or a browser extension.

| Command | What it does |
| --- | --- |
| `npm run web` | Build the web app and start the local production preview |
| `npm run build:web` | Compile Rust to WASM, check TypeScript and write the static app to `dist/web/` |
| `npm run preview:web` | Serve the last web build on port 4173 without rebuilding |
| `npm run dev:web` | Build WASM and start Vite on [port 5173](http://127.0.0.1:5173/) with frontend reloading |
| `npm run build:wasm` | Recompile just the worker's Rust module after Rust changes, then reload the development page |

To run the product elsewhere, copy the complete `dist/web/` directory and serve it over local HTTP or HTTPS. Opening `index.html` directly with `file://` can block the worker and WASM loading. The desktop frontend builds into `dist/desktop/`.

Use Chrome or Edge on desktop for **Save** in place. Choose **Open** and grant write access when saving. Browsers without writable folder access support **Open** or drag and drop, then **Export** to download a ZIP. Keep a separate backup. A browser cannot update multiple files atomically, so leave the tab open until saving finishes.

## Run on desktop

Install Node.js 24, npm and stable Rust with Cargo. On Ubuntu 24.04, install the Tauri build dependencies first.

```sh
sudo apt-get update
sudo apt-get install build-essential libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev
npm ci
npm run dev:desktop
```

On Windows use the MSVC Rust toolchain, Visual Studio C++ Build Tools and WebView2. On macOS install Xcode command line tools. For WSL with a graphical display try `WEBKIT_DISABLE_COMPOSITING_MODE=1 LIBGL_ALWAYS_SOFTWARE=1 npm run dev:desktop` if WebKit rendering fails. Running only `npm run dev` starts Vite without the desktop commands.

## Edit a save

1. **Make a separate backup of the complete folder** and close the game. Choose **Open** and select the directory containing `PARAM.SFO` and the character files. Extract ZIPs first.
2. Pick a character in **Slot**. The left panel holds **Char.**, **World** and **Warp**. Use the right panel for **Build**, **Inventory**, **Spells** and **Thomas's Storage**. Press Enter or leave a text or number field to apply the change. Clearing a number cancels that edit. Enter 0 explicitly to set zero. Choose a Warp destination to apply a preset. Editing any position field clears the preset selection. Orange dots mark changed tabs. An asterisk marks a changed slot.
3. To add an upgraded item, open **Thomas's Storage** and select **Weapon**, **Shield** or **Bow**. Click **Add** for the category and choose a base item in the new row. **Path** and **Level** show the available upgrades. Both lists stay empty for items without upgrades. **DUR** is the current durability. Direct **Inventory** edits include sorting fields and can affect equipped items. Use storage for additions where possible. Existing-only entries are preserved but cannot be added.
4. Check the profile, account ID and encryption switch. **Enc** produces encrypted output and **Dec** produces unencrypted output. The switch initially matches the source.
5. Use **Export** to write a ZIP outside the source folder. The browser downloads a finished ZIP. Desktop opens a save dialog. Standard save files appear at the archive root. If the folder contains extra files, select only those you want to include. Game encryption leaves the ZIP and the account ID readable. Export keeps edits pending. **Save** updates the selected folder in place, verifies it and marks it clean.

The editor reads files directly inside one directory and skips subdirectories. The desktop app also rejects symbolic links inside the folder. The limits are 16 MiB per file and 64 MiB total. If another program changes the folder, reopen it before saving. If a save fails, the editor attempts to restore its own writes and reports conflicting files. Check any reported files against your backup before reopening.

An unavailable slot is marked with a reason. If the editor cannot preserve all required data, it blocks **Save**. You can still confirm a **partial recovery ZIP** if at least one character opened. A recovery archive may omit unreadable files or lack shared character data and may be unusable in the game. Keep the original.

## Build and package the desktop app

```sh
npm run build:desktop
npm run build:desktop -- --no-bundle
```

The first command creates installers under `target/release/bundle/`. The second builds the executable alone under `target/release/`. Use the npm wrapper for Linux packaging. The window and launcher display **DemonSave PS3**, the Tauri identifier is `demonsave.ps3`, and the executable and Linux package use `demonsave-ps3-desktop` for side-by-side installation with the earlier editor.

The dev container includes Node, Rust, the WASM target and the Linux build libraries. Open the folder in Dev Containers or run the following from the project root.

```sh
docker compose up -d --build
docker compose exec app npm ci
docker compose exec app npm run test:rust
docker compose exec app npm test
```

Run the graphical desktop on a host with a display. See [architecture](docs/architecture.md) for the desktop and WASM adapters and [testing](docs/testing.md) for setup, coverage, fuzzing, reference comparisons and releases.

## Project layout

| Directory | Contents |
| --- | --- |
| `src/` | Shared React editor, components, hooks and backend contracts |
| `src/desktop/` and `src/web/` | Tauri and browser entry points and platform adapters |
| `crates/` and `src-tauri/` | Rust core, WASM bridge, test support and native application |
| `tests/` | Frontend unit tests, desktop and web E2E suites, and fixtures |
| `fuzz/` | Standalone Rust fuzzing workspace |
| `tools/` | Automation scripts and tool settings in `tools/config/` |
| `docs/` | Architecture, testing guide, migration inventory and [artwork](docs/artwork/README.md) |
| `dist/` | Frontend bundles in `desktop/` and `web/` |
| `artifacts/` | Coverage, Playwright output, [mutation history](docs/testing.md#mutation-testing) and locally staged packages |
| `target/` | Cargo build outputs and native installer bundles |
| `reports/` | Local project reviews retained separately from generated test results |

Run the npm scripts from the repository root. They select the tool configs and keep the two frontend builds independent.

## Credits and license

Based on [jij3x/DemonSave-PS3](https://github.com/jij3x/DemonSave-PS3), including its data tables and synthetic test fixtures. The RPCS3 MCP server is outside this project.

The original project credits [Wulf2k](https://github.com/Wulf2k/DeS-SaveEdit), [BuXXe](https://github.com/BuXXe/PARAM.PFD-PS3-Demons-Souls-Savegame-Tool), [Apollo](https://github.com/bucanero/apollo-ps3) and the [PS3 Dev Wiki](https://www.psdevwiki.com/ps3/) for save format research, and [Wikidot](http://demonssouls.wikidot.com/), [Fextralife](https://wiki.fextralife.com) and [RPCS3](https://rpcs3.net/) for game information.

[MIT license](LICENSE)
