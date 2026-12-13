use demonsave_core::{
    check, EditorError,
    ErrorCode::{
        Conflict, InvalidRequest, InvalidSave, Io, PermissionDenied, RecoveryRequired,
        VerificationFailed,
    },
    Files, Result, MAX_FILE, MAX_TOTAL,
};
use std::{
    fs,
    io::{Read, Write},
    ops::Deref,
    path::Path,
};

fn visit(dir: &Path, mut file: impl FnMut(String, &Path) -> Result<()>) -> Result<()> {
    for entry in fs::read_dir(dir).map_err(err)? {
        let entry = entry.map_err(err)?;
        let kind = entry.file_type().map_err(err)?;
        if kind.is_symlink() {
            return Err(InvalidSave.error("Links are not supported inside save folders"));
        }
        if !kind.is_file() {
            continue;
        }
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| InvalidSave.error("Invalid filename"))?;
        file(name, &entry.path())?;
    }
    Ok(())
}
pub fn read(dir: &Path) -> Result<Files> {
    let mut files = Files::new();
    let mut size = 0;
    visit(dir, |name, path| {
        let mut bytes = vec![];
        fs::File::open(path)
            .map_err(err)?
            .take(MAX_FILE as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(err)?;
        size += bytes.len();
        if bytes.len() > MAX_FILE || size > MAX_TOTAL {
            return Err(InvalidSave.error("Save exceeds 16 MiB per file or 64 MiB total"));
        }
        files.insert(name, bytes);
        Ok(())
    })?;
    check(&files)?;
    Ok(files)
}
fn err(e: std::io::Error) -> EditorError {
    let code = if e.kind() == std::io::ErrorKind::PermissionDenied {
        PermissionDenied
    } else {
        Io
    };
    code.error(e.to_string())
}
pub fn zip(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(
        path.parent()
            .ok_or_else(|| InvalidRequest.error("Missing ZIP destination"))?,
    )
    .map_err(err)?;
    tmp.write_all(bytes).map_err(err)?;
    tmp.as_file().sync_all().map_err(err)?;
    tmp.persist(path).map_err(|e| err(e.error))?;
    Ok(())
}
fn matches_file(path: &Path, expected: &[u8]) -> bool {
    let Ok(meta) = path.symlink_metadata() else {
        return false;
    };
    if !meta.is_file() || meta.len() != expected.len() as u64 {
        return false;
    }
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let mut buf = [0; 16 * 1024];
    for chunk in expected.chunks(buf.len()) {
        if file.read_exact(&mut buf[..chunk.len()]).is_err() || &buf[..chunk.len()] != chunk {
            return false;
        }
    }
    matches!(file.read(&mut buf[..1]), Ok(0))
}

// Each expected name must be observed exactly once, with identical bytes.
fn matches_folder<T: Deref<Target = [u8]>>(dir: &Path, expected: &Files<T>) -> Result<bool> {
    let mut remaining: std::collections::BTreeSet<_> = expected.keys().collect();
    let mut matches = true;
    visit(dir, |name, path| {
        if !remaining.remove(&name) || !matches_file(path, &expected[&name]) {
            matches = false;
        }
        Ok(())
    })?;
    Ok(matches && remaining.is_empty())
}

// Never overwrite a file that appeared since the last check. Filesystems such
// as FAT may lack hard links, so fall back to an exclusive create.
fn install(source: &Path, destination: &Path) -> Result<()> {
    if fs::hard_link(source, destination).is_ok() {
        return Ok(());
    }
    let mut from = fs::File::open(source).map_err(err)?;
    let mut to = fs::File::create_new(destination).map_err(err)?;
    std::io::copy(&mut from, &mut to).map_err(err)?;
    to.sync_all().map_err(err)
}

pub fn commit<T: Deref<Target = [u8]> + PartialEq>(
    dir: &Path,
    original: &Files<T>,
    next: &Files<T>,
) -> Result<()> {
    commit_with_verification(dir, original, next, matches_folder)
}

// The staging directory is on the destination filesystem so renames cannot cross devices.
fn commit_with_verification<T: Deref<Target = [u8]> + PartialEq>(
    dir: &Path,
    original: &Files<T>,
    next: &Files<T>,
    verify: impl FnOnce(&Path, &Files<T>) -> Result<bool>,
) -> Result<()> {
    check(next)?;
    let stage = tempfile::Builder::new()
        .prefix(".demonsave-")
        .tempdir_in(dir)
        .map_err(err)?;
    let backups = stage.path().join("before");
    let outputs = stage.path().join("after");
    fs::create_dir(&backups).map_err(err)?;
    fs::create_dir(&outputs).map_err(err)?;
    let mut staged = Files::<&[u8]>::new();
    for (n, b) in next {
        if original.get(n) == Some(b) {
            continue;
        }
        let mut file = fs::File::create_new(outputs.join(n)).map_err(err)?;
        file.write_all(b).map_err(err)?;
        file.sync_all().map_err(err)?;
        staged.insert(n.clone(), b);
    }
    if !matches_folder(&outputs, &staged)? {
        return Err(VerificationFailed.error("Staging verification failed"));
    }
    if !matches_folder(dir, original)? {
        return Err(Conflict.error("Folder changed on disk. Reopen before saving."));
    }
    let mut moved = vec![];
    let mut placed = vec![];
    let mut conflicts = std::collections::BTreeSet::new();
    let write = (|| -> Result<()> {
        for (n, b) in original {
            if next.get(n) != Some(b) {
                if !matches_file(&dir.join(n), b) {
                    return Err(Conflict.error(format!(
                        "Folder changed on disk. Check {n} before reopening."
                    )));
                }
                fs::rename(dir.join(n), backups.join(n)).map_err(err)?;
                moved.push(n);
                if !matches_file(&backups.join(n), b) {
                    return Err(Conflict.error(format!(
                        "Folder changed during save. Check {n} before reopening."
                    )));
                }
            }
        }
        for (n, b) in next {
            if original.get(n) != Some(b) {
                install(&outputs.join(n), &dir.join(n))
                    .map_err(|e| e.code.error(format!("Could not install {n}. {e}")))?;
                placed.push(n);
            }
        }
        if !verify(dir, next)? {
            return Err(VerificationFailed.error("Verification failed"));
        }
        Ok(())
    })();
    if let Err(e) = write {
        for n in placed.into_iter().rev() {
            let path = dir.join(n);
            let removed = stage.path().join(format!("rollback-{n}"));
            if !matches_file(&path, &next[n]) || fs::rename(&path, &removed).is_err() {
                conflicts.insert(n.as_str());
            } else if !matches_file(&removed, &next[n]) {
                // A writer raced the rename. Preserve their version, even if
                // the destination has already been taken again.
                let _ = install(&removed, &path);
                conflicts.insert(n.as_str());
            }
        }
        for n in moved {
            if !conflicts.contains(n.as_str()) && install(&backups.join(n), &dir.join(n)).is_err() {
                conflicts.insert(n.as_str());
            }
        }
        if !conflicts.is_empty() || !matches!(matches_folder(dir, original), Ok(true)) {
            let detail = if conflicts.is_empty() {
                String::new()
            } else {
                format!(
                    " Check {}.",
                    conflicts.into_iter().collect::<Vec<_>>().join(", ")
                )
            };
            return Err(RecoveryRequired.error(format!(
                "{e}.{detail} Recovery files retained at {}",
                stage.keep().display()
            )));
        }
        return Err(e);
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn concurrent_writes_survive_rollback() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let old = Files::from([
            ("updated".into(), vec![1]),
            ("deleted".into(), vec![2]),
            ("normal".into(), vec![3]),
            ("gone".into(), vec![4]),
        ]);
        let next = Files::from([
            ("updated".into(), vec![5]),
            ("added".into(), vec![6]),
            ("normal".into(), vec![7]),
            ("gone".into(), vec![8]),
        ]);
        commit(dir, &Files::new(), &old).unwrap();
        let error = commit_with_verification(dir, &old, &next, |dir, expected| {
            for name in ["updated", "deleted", "added"] {
                fs::write(dir.join(name), [33]).unwrap();
            }
            fs::remove_file(dir.join("gone")).unwrap();
            matches_folder(dir, expected)
        })
        .unwrap_err();
        assert_eq!(error.code, RecoveryRequired);
        let message = error.message;
        for name in ["updated", "deleted", "added"] {
            assert!(message.contains(name));
            assert_eq!(fs::read(dir.join(name)).unwrap(), [33]);
        }
        assert!(!dir.join("gone").exists());
        assert_eq!(fs::read(dir.join("normal")).unwrap(), [3]);
        let backup = Path::new(message.split("retained at ").nth(1).unwrap());
        assert_eq!(fs::read(backup.join("before/updated")).unwrap(), [1]);
    }
    #[test]
    fn native_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        assert_eq!(read(dir).unwrap(), Files::new());
        fs::create_dir(dir.join("sub")).unwrap();
        let mut old = Files::new();
        for name in ["param.Sfo", "User.DAT", "PARAM.PFD", "ICON0.PNG"] {
            old.insert(name.to_owned(), (0..=255).cycle().take(66000).collect());
        }
        commit(dir, &Files::new(), &old).unwrap();
        assert_eq!(read(dir).unwrap(), old);
        assert!(read(&dir.join("param.Sfo")).is_err());
        assert!(read(&dir.join("missing")).is_err());
        let mut next = old.clone();
        next.remove("PARAM.PFD");
        next.insert("User.DAT".into(), vec![1; 4000]);
        commit(dir, &old, &next).unwrap();
        assert_eq!(read(dir).unwrap(), next);
        assert!(commit(dir, &old, &next).is_err());
        let mut conflict = next.clone();
        conflict.insert("sub".into(), vec![1]);
        conflict.remove("param.Sfo");
        assert!(commit(dir, &next, &conflict).is_err());
        assert_eq!(read(dir).unwrap(), next);
        zip(&dir.join("sub/out.zip"), &[1; 256]).unwrap();
        zip(&dir.join("sub/out.zip"), &[3; 5]).unwrap();
        assert_eq!(fs::read(dir.join("sub/out.zip")).unwrap(), vec![3; 5]);
        assert!(zip(&dir.join("missing/out.zip"), &[]).is_err());
    }
    #[test]
    fn open_folder_names() {
        use demonsave_core::Session;
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let mut files = test_support::fixture(false).0;
        let metadata = files.remove("PARAM.SFO").unwrap();
        let open = || Session::open("sample".into(), read(dir).unwrap());
        assert!(open().is_err());
        commit(dir, &Files::new(), &files).unwrap();
        assert!(open().is_err());
        for name in ["PARAM.SFO", "param.sfo", "PaRaM.SfO"] {
            let mut next = files.clone();
            next.insert(name.into(), metadata.clone());
            commit(dir, &files, &next).unwrap();
            assert_eq!(open().unwrap().view.slots.len(), 4);
            commit(dir, &next, &files).unwrap();
        }
        fs::create_dir(dir.join("PARAM.SFO")).unwrap();
        assert!(open().is_err());
        assert!(commit(&dir.join("missing"), &Files::new(), &files).is_err());
    }

    #[test]
    fn edit_on_disk() {
        use demonsave_core::{
            archive,
            savefile::{Edit, Scalar},
            Request, Session,
        };
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("sample");
        fs::create_dir(&dir).unwrap();
        let open = || Session::open("sample".into(), read(&dir).unwrap()).unwrap();
        let mut original = test_support::fixture(false).0;
        original.insert("extra.bin".into(), vec![12, 16, 42]);
        commit(&dir, &Files::new(), &original).unwrap();
        for encrypted in [true, false] {
            let mut session = open();
            let name = if encrypted { "First" } else { "Second" };
            session
                .apply(
                    0,
                    3,
                    vec![Edit::Field {
                        name: "name".into(),
                        value: Scalar::Text(name.into()),
                    }],
                )
                .unwrap();
            let request = Request {
                revision: session.view.revision,
                encrypted,
                profile: 7,
                account: session.view.account.clone(),
            };
            let output = session
                .prepare_save(&request, &mut crate::random)
                .unwrap()
                .original;
            let copy = temp.path().join("export.zip");
            let bytes = archive(&output).unwrap();
            zip(&copy, &bytes).unwrap();
            assert_eq!(fs::read(copy).unwrap(), bytes);
            assert!(matches_folder(&dir, &session.original).unwrap());
            commit(&dir, &session.original, &output).unwrap();
            let after = open();
            assert!(after.view.warnings.is_empty());
            assert_eq!(after.view.profile, 7);
            assert_eq!(after.view.encrypted, encrypted);
            assert_eq!(after.original.contains_key("PARAM.PFD"), encrypted);
            assert_eq!(*after.original["extra.bin"], original["extra.bin"]);
            for (previous, current) in session.view.slots.iter().zip(&after.view.slots) {
                assert_eq!(previous.character, current.character);
            }
        }
    }

    #[test]
    fn invalid_entries() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let file = fs::File::create(dir.join("large")).unwrap();
        file.set_len((MAX_FILE + 1) as u64).unwrap();
        assert!(read(dir).is_err());
        #[cfg(unix)]
        {
            file.set_len(0).unwrap();
            std::os::unix::fs::symlink(dir.join("large"), dir.join("link")).unwrap();
            assert!(read(dir).is_err())
        }
    }
}
