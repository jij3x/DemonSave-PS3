# Editor architecture

## Boundaries

| Location | Owns |
| --- | --- |
| `src/App.tsx` and `src/components/` | Landing page, toolbar, workspace, input drafts and dialogs |
| `src/hooks/useEditorDocument.ts` | Open, Save, Export, Close, slot selection, progress and discard confirmation |
| `src/hooks/useEditQueue.ts` | Ordered edit submissions and merging one changed slot at a time |
| `src/hooks/useSaveValidation.ts` | Folder options, validation and building a request from the latest revision |
| `src/backend/interface.ts` | The asynchronous `Backend` interface passed to React |
| `src/desktop/main.tsx` and `src/desktop/tauri.ts` | Desktop entry point, window events and calls to the seven desktop commands |
| `src/web/main.tsx`, `src/web/browser.ts` and `src/web/DropZone.tsx` | Browser entry point, permissions, pickers, dropped files and downloads |
| `src/web/worker.ts`, `src/web/save.ts` and `src/web/wasm.ts` | Browser file streams, secure random bytes and the worker's WASM interface |
| `crates/demonsave-wasm/` | Browser session, snapshot checks, proposed file changes and write verification |
| `src-tauri/src/lib.rs` | Native dialogs, one active document, job scheduling, progress events and system randomness |
| `src-tauri/src/storage.rs` | Folder reads, staged writes, conflict checks, rollback and ZIP destination |
| `crates/demonsave-core/src/lib.rs` | File map, slot resolution, session lifecycle, output and ZIP encoding |
| `savefile.rs` in the core | Public character model, edit types and comparison with reopened data |
| `savefile/layout.rs` and `savefile/parse.rs` | Binary offsets, field formats, bounds checks and decoding the active records |
| `savefile/rules.rs` and `game_data.rs` | Edit batches, validation, equipment relationships, inventory allocation and the embedded catalog |
| `savefile/write.rs` | Patching character data and writing the shared character summary |
| `error.rs` in the core and `src/backend/errors.ts` | Shared error codes and conversion of platform errors |
| `crypto.rs`, `pfd.rs` and `sfo.rs` in the core | Cryptographic operations, protected files, integrity metadata and profile fields |

Run `npm run gen:contracts` after changing the Rust data types. The `contracts` example generates `src/backend/generated.ts` using ts-rs. Commit that file together with the Rust change.

The shared stylesheet stacks the panels on narrow screens. Rust supplies field maxima, marks experimental and system entries as existing-only, and builds the selectable item lists, base items, ordered upgrade paths, levels and resulting item IDs from the embedded game catalog. The UI uses those choices for the separate inventory and storage layouts. A new row stays local until the user selects an item. Additional row edits can refer to `@added` within the same edit batch. Rust resets durability when the base changes and retains it for path or level changes in storage.

Only the active character tab, editor tab and item category mount controls. Navigation survives slot changes. Pending rows, scroll positions and the selected warp destination live above the panels and reset when the slot or saved revision changes. Item and upgrade pickers populate their full option list on focus or mouse down and collapse on blur.

Tables with more than 48 rows mount the visible range plus six rows of overscan on each side. Spacer rows preserve scroll height. The focused row stays mounted so scrolling cannot discard an input draft. The range calculation assumes a uniform row height within a category. Keep controls on one line when changing the grid layout.

## Command results

Open and Save return a complete `View` to establish a baseline. An edit returns a `SlotUpdate` with the affected slot and next revision. The queue captures the slot when an input submits, reads the latest accepted revision when the command starts, and checks both values on the reply. It preserves the other slots by reference. Save, Export and slot changes wait for queued edits before validating the folder options. Close waits for the same queue before deciding whether to ask about unsaved changes.

The core returns `EditorError` with a stable `code` and a display `message`. Tauri serializes those fields and adds the operation name for background jobs. The WASM bridge sends the same fields as JSON. The worker copies both fields into a plain object so that structured cloning preserves the code. Both adapters reject failed commands with a `BackendError`. Use its code for decisions. Picker cancellation returns `null` for Open or `false` for Export. Warnings and failed slot details remain part of a successfully opened view.

## Document lifetime

The native picker supplies a directory to Rust. The core accepts a map of original filenames to byte buffers and checks names and size limits. It uses case-insensitive lookup, resolves rotating file copies, and builds a plaintext working set with up to four characters. The UI receives the folder name, editable model and diagnostics. On desktop, absolute paths, protected bytes and raw save files stay in Rust.

Each edit batch supplies a slot ID and the revision it was based on. The session checks the revision, applies the batch to a copy and renders the result for validation. It compares the rendered bytes against the original plaintext to track dirty slots. React recomputes row differences only when the active character or its baseline changes. A failed batch leaves the session unchanged. Inputs queue corrections even if the previous edit is still awaiting a reply. The inventory planner allocates record positions and durability indices separately using only live rows. Edits that could change a shared durability entry are rejected.

The original files, plaintext and proposed save share immutable buffers. Decryption and encryption detach the files they transform. Plaintext output renders dirty slots, updates shared character data and profile metadata only where bytes differ, and keeps untouched files shared. The desktop and browser adapters keep both versions available for rollback until verification succeeds. Save and Export both use `Session::prepare_output`. It reopens the proposed files and compares profile, account, slot identities, character fields, equipment and active records against the intended model. The comparison accounts for float32 rounding and repacked storage and spells. Confirmed partial recovery may omit unreadable files. Every editable character must still pass the same comparison. The ZIP contains standard save files plus explicitly selected extras. The source folder and edit baseline are unchanged by export.

The desktop adapter stages changed files in the selected folder and compares disk contents against the original snapshot in 16 KiB chunks. It verifies originals as they move aside, installs changes without replacing unexpected files and checks the complete result. On failure it rolls back files that still match its writes and retains a recovery directory if restoration fails or another writer intervenes. Multiple filesystem operations can be interrupted by a crash or power failure. Keep an independent backup.

## Desktop permissions

The packaged webview starts with `default-src 'none'`. The [desktop policy](../src-tauri/tauri.conf.json) permits the app's bundled scripts, styles and images and limits connections to Tauri IPC. The [main window](../src-tauri/capabilities/default.json) can register and remove event listeners and destroy its window after close confirmation. The Rust commands still own file selection and writes. Review the [Tauri CSP guidance](https://v2.tauri.app/security/csp/) when adding asset types or transports.

## Browser integration

The browser build uses `tools/config/vite.web.config.ts` to select `src/web/main.tsx` in the shared HTML template. Its relative asset paths support serving from a subdirectory. Cargo builds `demonsave-wasm` as a `cdylib` for `wasm32-unknown-unknown`. Vite loads it with `?init` in a dedicated worker. The web bundle has no Tauri imports and the desktop build can run without a WASM toolchain.

The browser serializes operations for one document. Close terminates its worker after queued work finishes, releasing the WASM instance. The next Open creates a fresh worker. Rust owns the active session, original bytes, pending changes and catalog. For each call, the worker fills a Rust-allocated buffer with a JSON command and optional binary payload. File bytes and ZIPs cross the boundary as bytes. The worker reads the response before the next command and uses a fresh memory view after allocations. A negative response length gives the byte count of a UTF-8 JSON `EditorError`. The browser supplies cryptographic randomness with `crypto.getRandomValues` for encrypted output.

A writable folder handle is selected on the main thread and shared with the worker. On Save, the main thread requests write permission. The worker rereads the folder before preparing output. Each verification pass begins with shared references to the expected files. Rust checks one incoming file at a time and removes its name on a byte match. Unexpected, duplicate, changed or missing files fail verification. Rust returns only the changes to apply. The worker uses a Web Lock when available, rechecks each affected file and requests an exclusive writable stream. After the worker writes them, Rust compares another complete read with the proposed files before making the new session current. On failure the worker compares each touched file to its expected post-write state before restoring it. Conflicting files are left alone and reported by name. This cannot protect against a tab closing mid-write.

Folder input and drag and drop grant read-only access. The browser starts a Blob download only after the ZIP is complete. It never opens a writable target for export. The Playwright desktop driver remains test-only. The web tests load the built module directly through the shipped worker.
