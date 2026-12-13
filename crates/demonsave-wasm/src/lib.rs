//! One editor per browser worker. Only file I/O and random bytes need a host.
use demonsave_core::{
    game_data::CATALOG,
    savefile::Edit,
    EditorError,
    ErrorCode::{Conflict, Internal, InvalidRequest, InvalidSave, NoDocument, VerificationFailed},
    Files, Request, Result, Session, SharedFiles, MAX_FILE, MAX_TOTAL,
};
use serde::{Deserialize, Serialize};
use std::{cell::RefCell, io::Read, mem};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Command {
    Catalog,
    Begin {
        verify: Option<Verify>,
    },
    File {
        name: String,
    },
    Open {
        folder: String,
    },
    Slot {
        id: u8,
    },
    Apply {
        revision: u32,
        id: u8,
        edits: Vec<Edit>,
    },
    Prepare {
        options: Request,
    },
    Read {
        name: String,
        original: bool,
    },
    Commit,
    Zip {
        options: Request,
        recovery: bool,
        #[serde(default)]
        extras: Vec<String>,
    },
    Cancel,
    Close,
}

#[derive(Serialize)]
struct Change<'a> {
    name: &'a str,
    before: bool,
    after: bool,
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Verify {
    Original,
    Pending,
}
impl Verify {
    fn error(self) -> EditorError {
        match self {
            Self::Original => Conflict.error("Folder changed on disk. Reopen before saving."),
            Self::Pending => VerificationFailed.error("Save verification failed"),
        }
    }
}

#[derive(Default)]
enum Snapshot {
    #[default]
    Idle,
    Opening(Files),
    // Only shared references are retained. Remove each as its bytes match.
    Checking(Verify, SharedFiles),
}
impl Snapshot {
    fn finish(&mut self, phase: Verify) -> Result<()> {
        match mem::take(self) {
            Self::Checking(target, remaining) if phase == target && remaining.is_empty() => Ok(()),
            _ => Err(phase.error()),
        }
    }
}

#[derive(Default)]
struct Editor {
    current: Option<Session>,
    pending: Option<Session>,
    snapshot: Snapshot,
}

fn json(value: &impl Serialize) -> Result<Vec<u8>> {
    serde_json::to_vec(value).map_err(|e| Internal.error(e.to_string()))
}

impl Editor {
    fn current(&mut self) -> Result<&mut Session> {
        self.current
            .as_mut()
            .ok_or_else(|| NoDocument.error("No save open"))
    }

    fn pending(&self) -> Result<&Session> {
        self.pending
            .as_ref()
            .ok_or_else(|| InvalidRequest.error("No save prepared"))
    }

    fn execute(&mut self, command: Command, mut bytes: &[u8]) -> Result<Vec<u8>> {
        use Command::*;
        let mut random = |out: &mut [u8]| {
            bytes
                .read_exact(out)
                .map_err(|_| Internal.error("Missing browser randomness"))
        };
        match command {
            Catalog => json(&*CATALOG),
            Begin { verify } => {
                self.snapshot = match verify {
                    None => Snapshot::Opening(Files::new()),
                    Some(Verify::Original) => {
                        Snapshot::Checking(Verify::Original, self.current()?.original.clone())
                    }
                    Some(Verify::Pending) => {
                        Snapshot::Checking(Verify::Pending, self.pending()?.original.clone())
                    }
                };
                json(&(MAX_FILE, MAX_TOTAL))
            }
            File { name } => {
                match &mut self.snapshot {
                    Snapshot::Opening(files) => {
                        if files.insert(name, bytes.to_vec()).is_some() {
                            return Err(InvalidSave.error("Duplicate filename"));
                        }
                    }
                    Snapshot::Checking(phase, remaining) => {
                        if remaining.remove(&name).as_deref() != Some(bytes) {
                            let message = phase.error();
                            self.snapshot = Snapshot::Idle;
                            return Err(message);
                        }
                    }
                    Snapshot::Idle => return Err(InvalidRequest.error("Missing snapshot")),
                }
                json(&())
            }
            Open { folder } => {
                let Snapshot::Opening(files) = mem::take(&mut self.snapshot) else {
                    return Err(InvalidRequest.error("Missing save files"));
                };
                let session = Session::open(folder, files)?;
                let view = json(&session.view)?;
                self.current = Some(session);
                self.pending = None;
                Ok(view)
            }
            Slot { id } => json(
                self.current()?
                    .view
                    .slots
                    .iter()
                    .find(|s| s.id == id)
                    .ok_or_else(|| InvalidRequest.error("Missing slot"))?,
            ),
            Apply {
                revision,
                id,
                edits,
            } => json(&self.current()?.apply(revision, id, edits)?),
            Prepare { options } => {
                self.snapshot.finish(Verify::Original)?;
                let current = self.current()?;
                let next = current.prepare_save(&options, &mut random)?;
                let old = &current.original;
                let new = &next.original;
                let mut changes = Vec::new();
                for (name, data) in new {
                    if old.get(name) != Some(data) {
                        changes.push(Change {
                            name,
                            before: old.contains_key(name),
                            after: true,
                        });
                    }
                }
                for name in old.keys().filter(|n| !new.contains_key(*n)) {
                    changes.push(Change {
                        name,
                        before: true,
                        after: false,
                    });
                }
                let result = json(&changes)?;
                self.pending = Some(next);
                Ok(result)
            }
            Read { name, original } => {
                let source = if original {
                    &*self.current()?
                } else {
                    self.pending()?
                };
                source
                    .original
                    .get(&name)
                    .map(|b| b.to_vec())
                    .ok_or_else(|| InvalidRequest.error("Missing file"))
            }
            Commit => {
                self.snapshot.finish(Verify::Pending)?;
                let next = self.pending()?;
                let view = json(&next.view)?;
                self.current = self.pending.take();
                Ok(view)
            }
            Zip {
                options,
                recovery,
                extras,
            } => self
                .current()?
                .export_zip(&options, recovery, &extras, &mut random),
            Cancel => {
                self.pending = None;
                self.snapshot = Snapshot::Idle;
                json(&())
            }
            Close => {
                *self = Self::default();
                json(&())
            }
        }
    }
}

thread_local! {
    static EDITOR: RefCell<Editor> = RefCell::new(Editor::default());
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

// The host fills a Rust-owned buffer with UTF-8 command JSON followed by optional
// raw file or random bytes. No pointers from JavaScript are dereferenced by Rust.
#[no_mangle]
pub extern "C" fn input(size: usize) -> *mut u8 {
    BUFFER.with_borrow_mut(|buffer| {
        buffer.resize(size, 0);
        buffer.as_mut_ptr()
    })
}

// Return the byte count of the response, or a negative count for a JSON EditorError.
// The output is valid until the next call to input or execute.
#[no_mangle]
pub extern "C" fn execute(json_size: usize) -> i32 {
    BUFFER.with_borrow_mut(|buffer| {
        let result = EDITOR.with_borrow_mut(|editor| {
            let (header, bytes) = buffer
                .split_at_checked(json_size)
                .ok_or_else(|| InvalidRequest.error("Invalid command length"))?;
            let command =
                serde_json::from_slice(header).map_err(|e| InvalidRequest.error(e.to_string()))?;
            editor.execute(command, bytes)
        });
        match result {
            Ok(bytes) => {
                *buffer = bytes;
                buffer.len() as i32
            }
            Err(error) => {
                *buffer = serde_json::to_vec(&error).expect("EditorError serializes to JSON");
                -(buffer.len() as i32)
            }
        }
    })
}

#[no_mangle]
pub extern "C" fn output() -> *const u8 {
    BUFFER.with_borrow(|buffer| buffer.as_ptr())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_cross_the_buffer_as_json() {
        let command = br#"{"kind":"slot","id":1}"#;
        BUFFER.with_borrow_mut(|b| *b = command.to_vec());
        let length = execute(command.len());
        BUFFER.with_borrow(|b| {
            assert_eq!(length, -(b.len() as i32));
            assert_eq!(
                serde_json::from_slice::<serde_json::Value>(b).unwrap(),
                serde_json::json!({"code": "noDocument", "message": "No save open"})
            );
        });
    }

    fn verify_files(editor: &mut Editor, phase: Verify, files: &Files) -> Result<()> {
        editor.execute(
            Command::Begin {
                verify: Some(phase),
            },
            &[],
        )?;
        for (name, bytes) in files {
            editor.execute(Command::File { name: name.clone() }, bytes)?;
        }
        Ok(())
    }

    #[test]
    fn verification_requires_every_file_exactly_once_in_the_right_phase() {
        let mut files = test_support::fixture(false).0;
        let mut editor = Editor {
            current: Some(Session::open("fixture".into(), files.clone()).unwrap()),
            ..Editor::default()
        };
        let phase = Verify::Original;
        verify_files(&mut editor, phase, &files).unwrap();
        assert!(editor.snapshot.finish(Verify::Pending).is_err());
        verify_files(&mut editor, phase, &files).unwrap();
        let duplicate = Command::File {
            name: "USER.DAT".into(),
        };
        assert!(editor.execute(duplicate, &files["USER.DAT"]).is_err());
        assert!(editor.snapshot.finish(phase).is_err());
        files.remove("USER.DAT");
        verify_files(&mut editor, phase, &files).unwrap();
        assert!(editor.snapshot.finish(phase).is_err());
        files.insert("unexpected".into(), vec![]);
        assert!(verify_files(&mut editor, phase, &files).is_err());
    }

    #[test]
    fn unsuccessful_writes_keep_the_current_revision_and_original_files() {
        let snapshot = test_support::fixture(false).0;
        let mut editor = Editor {
            snapshot: Snapshot::Opening(snapshot.clone()),
            ..Editor::default()
        };
        editor
            .execute(
                Command::Open {
                    folder: "test".into(),
                },
                &[],
            )
            .unwrap();
        let prepare = || Command::Prepare {
            options: Request {
                revision: 0,
                profile: 28,
                account: None,
                encrypted: true,
            },
        };
        verify_files(&mut editor, Verify::Original, &snapshot).unwrap();
        assert_eq!(
            editor.execute(prepare(), &[0; 2]).unwrap_err().code,
            Internal
        );
        verify_files(&mut editor, Verify::Original, &snapshot).unwrap();
        editor.execute(prepare(), &[1; 4096]).unwrap();
        assert_eq!(
            verify_files(&mut editor, Verify::Pending, &snapshot)
                .unwrap_err()
                .code,
            VerificationFailed
        );
        assert_eq!(
            editor.execute(Command::Commit, &[]).unwrap_err().code,
            VerificationFailed
        );
        editor.execute(Command::Cancel, &[]).unwrap();
        assert!(editor.pending.is_none());
        let session = editor.current().unwrap();
        assert_eq!(session.view.revision, 0);
        for (name, bytes) in snapshot {
            assert_eq!(*session.original[&name], bytes);
        }
    }
}
