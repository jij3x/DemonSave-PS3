mod storage;
use demonsave_core::{
    game_data::CATALOG,
    savefile::Edit,
    EditorError,
    ErrorCode::{Busy, Internal, InvalidRequest, NoDocument},
    Request, Result, Session, Slot, SlotUpdate, View,
};
use serde::Serialize;
use std::{path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager, State};
struct Document {
    dir: PathBuf,
    session: Session,
}
#[derive(Default)]
struct Editor(Mutex<Option<Document>>);
#[derive(Serialize)]
struct Error {
    operation: &'static str,
    #[serde(flatten)]
    cause: EditorError,
}
type Response<T> = std::result::Result<T, Error>;
async fn task<T: Send + 'static>(
    app: tauri::AppHandle,
    operation: &'static str,
    f: impl FnOnce(&mut Option<Document>) -> Result<T> + Send + 'static,
) -> Response<T> {
    let _ = app.emit("editor-progress", operation);
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Editor>();
        let mut doc = state.0.try_lock().map_err(|_| Busy.error("Editor busy"))?;
        f(&mut doc)
    })
    .await
    .map_err(|e| Internal.error(e.to_string()))
    .and_then(|x| x)
    .map_err(|cause| Error { operation, cause })
}
fn loaded(doc: &mut Option<Document>) -> Result<&mut Document> {
    doc.as_mut().ok_or_else(|| NoDocument.error("No save open"))
}
fn random(b: &mut [u8]) -> Result<()> {
    getrandom::fill(b).map_err(|e| Internal.error(e.to_string()))
}
#[tauri::command]
async fn open_save(app: tauri::AppHandle) -> Response<Option<View>> {
    let Some(selected) = rfd::AsyncFileDialog::new()
        .set_title("Open PS3 save folder")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    let dir = selected.path().to_owned();
    task(app, "Opening save", move |state| {
        let name = dir
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let session = Session::open(name, storage::read(&dir)?)?;
        let view = session.view.clone();
        *state = Some(Document { dir, session });
        Ok(Some(view))
    })
    .await
}
#[tauri::command]
fn get_editor_data() -> &'static demonsave_core::game_data::Catalog {
    &CATALOG
}
#[tauri::command]
fn get_slot(state: State<'_, Editor>, id: u8) -> Result<Slot> {
    let mut doc = state.0.try_lock().map_err(|_| Busy.error("Editor busy"))?;
    loaded(&mut doc)?
        .session
        .view
        .slots
        .iter()
        .find(|s| s.id == id)
        .cloned()
        .ok_or_else(|| InvalidRequest.error("Missing slot"))
}
#[tauri::command]
async fn apply_edits(
    app: tauri::AppHandle,
    revision: u32,
    id: u8,
    edits: Vec<Edit>,
) -> Response<SlotUpdate> {
    task(app, "Updating character", move |state| {
        loaded(state)?.session.apply(revision, id, edits)
    })
    .await
}
#[tauri::command]
async fn save(app: tauri::AppHandle, options: Request) -> Response<View> {
    task(app, "Saving", move |state| {
        let doc = loaded(state)?;
        let session = &doc.session;
        let next = session.prepare_save(&options, &mut random)?;
        storage::commit(&doc.dir, &session.original, &next.original)?;
        doc.session = next;
        Ok(doc.session.view.clone())
    })
    .await
}
#[tauri::command]
async fn export_zip(
    app: tauri::AppHandle,
    options: Request,
    recovery: bool,
    extras: Vec<String>,
) -> Response<bool> {
    let name = app
        .state::<Editor>()
        .0
        .try_lock()
        .ok()
        .and_then(|s| s.as_ref().map(|d| d.session.view.folder.clone()))
        .unwrap_or_else(|| "save".into());
    let Some(path) = rfd::AsyncFileDialog::new()
        .set_title("Export PS3 save")
        .add_filter("ZIP", &["zip"])
        .set_file_name(format!("{name}.zip"))
        .save_file()
        .await
    else {
        return Ok(false);
    };
    task(app, "Exporting ZIP", move |state| {
        let doc = loaded(state)?;
        let path = path.path();
        if path
            .extension()
            .is_none_or(|e| !e.eq_ignore_ascii_case("zip"))
        {
            return Err(InvalidRequest.error("Choose a .zip filename"));
        }
        if path.parent().and_then(|p| p.canonicalize().ok()) == doc.dir.canonicalize().ok() {
            return Err(InvalidRequest.error("Export outside the original save folder"));
        }
        let bytes = doc
            .session
            .export_zip(&options, recovery, &extras, &mut random)?;
        storage::zip(path, &bytes)?;
        Ok(true)
    })
    .await
}
#[tauri::command]
fn close_save(state: State<'_, Editor>) -> Result<()> {
    *state.0.try_lock().map_err(|_| Busy.error("Editor busy"))? = None;
    Ok(())
}
pub fn run() {
    tauri::Builder::default()
        .manage(Editor::default())
        .invoke_handler(tauri::generate_handler![
            open_save,
            get_editor_data,
            get_slot,
            apply_edits,
            save,
            export_zip,
            close_save
        ])
        .run(tauri::generate_context!())
        .expect("Unable to launch DemonSave PS3")
}
