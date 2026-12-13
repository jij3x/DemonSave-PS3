//! Platform-independent editor. Session owns the original, plaintext and pending edits.
mod error;
pub use error::{EditorError, ErrorCode};
use ErrorCode::{
    InvalidEdit, InvalidSave, Io, RecoveryRequired, StaleRevision, VerificationFailed,
};

pub mod crypto;
pub mod game_data;
pub mod pfd;
pub mod savefile;
pub mod sfo;
use savefile::{Character, Edit};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Cursor, Write},
    ops::Deref,
    sync::Arc,
};
use ts_rs::TS;
pub type Files<T = Vec<u8>> = BTreeMap<String, T>;
pub type SharedFiles = Files<FileBytes>;

/// Snapshots share file contents until a codec actually writes to them.
/// Keeping the Vec inside the Arc lets Open take ownership without copying.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FileBytes(Arc<Vec<u8>>);

impl From<Vec<u8>> for FileBytes {
    fn from(bytes: Vec<u8>) -> Self {
        Self(Arc::new(bytes))
    }
}
impl Deref for FileBytes {
    type Target = [u8];

    fn deref(&self) -> &[u8] {
        &self.0
    }
}
impl AsRef<[u8]> for FileBytes {
    fn as_ref(&self) -> &[u8] {
        self
    }
}
impl AsMut<[u8]> for FileBytes {
    fn as_mut(&mut self) -> &mut [u8] {
        self.make_mut()
    }
}
impl FileBytes {
    fn make_mut(&mut self) -> &mut Vec<u8> {
        Arc::make_mut(&mut self.0)
    }
}

pub type Result<T> = std::result::Result<T, EditorError>;
pub const MAX_FILE: usize = 16 * 1024 * 1024;
pub const MAX_TOTAL: usize = 64 * 1024 * 1024;
fn protected(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    if name == "PARAM.SFO" {
        return true;
    }
    let Some(prefix) = name.strip_suffix("USER.DAT") else {
        return false;
    };
    // One optional rotation digit, then the primary or a numbered slot.
    let slot = prefix.strip_prefix(['1', '2']).unwrap_or(prefix);
    matches!(slot, "" | "01" | "02" | "03" | "04")
}

// Only standard game files are included in ZIPs without explicit consent.
fn game_file(name: &str) -> bool {
    protected(name)
        || matches!(
            name.to_ascii_uppercase().as_str(),
            "PARAM.PFD" | "ICON0.PNG" | "ICON1.PAM" | "PIC0.PNG" | "PIC1.PNG" | "SND0.AT3"
        )
}
pub fn check<T: Deref<Target = [u8]>>(files: &Files<T>) -> Result<()> {
    let mut size = 0;
    let mut seen = BTreeSet::new();
    for (n, b) in files {
        if n.is_empty()
            || n.len() > u16::MAX as usize
            || matches!(n.as_str(), "." | "..")
            || n.contains(['/', '\\', '\0', ':'])
            || !seen.insert(n.to_ascii_uppercase())
        {
            return Err(InvalidSave.error(format!("Ambiguous or invalid file name {n}")));
        }
        if b.len() > MAX_FILE {
            return Err(InvalidSave.error(format!("{n} exceeds 16 MiB")));
        }
        size += b.len();
        if size > MAX_TOTAL {
            return Err(InvalidSave.error("Save exceeds 64 MiB"));
        }
    }
    Ok(())
}
pub fn resolve<T: Deref<Target = [u8]>>(files: &Files<T>, i: u8) -> Option<String> {
    let suffix = if i == 0 {
        "USER.DAT".into()
    } else {
        format!("0{i}USER.DAT")
    };
    let names = ["", "1", "2"].map(|prefix| {
        files
            .keys()
            .find(|n| n.eq_ignore_ascii_case(&format!("{prefix}{suffix}")))
            .cloned()
    });
    (0..3)
        .find(|&j| names[j].is_some() && names[(j + 1) % 3].is_none())
        .and_then(|j| names[j].clone())
        .or_else(|| names.into_iter().flatten().next())
}
#[derive(Clone, Serialize, TS)]
pub struct Slot {
    pub id: u8,
    pub character: Character,
    pub dirty: bool,
    #[serde(skip)]
    file: String,
}
#[derive(Serialize, TS)]
pub struct SlotUpdate {
    pub revision: u32,
    pub slot: Slot,
}
#[derive(Clone, Serialize, TS)]
pub struct View {
    pub folder: String,
    pub extras: Vec<String>,
    pub slots: Vec<Slot>,
    pub failed: BTreeMap<u8, String>,
    pub warnings: Vec<String>,
    pub profile: u8,
    pub account: Option<String>,
    pub encrypted: bool,
    pub revision: u32,
}
#[derive(Clone, Deserialize, Serialize, TS)]
pub struct Request {
    pub revision: u32,
    pub profile: u8,
    pub account: Option<String>,
    pub encrypted: bool,
}
pub struct Session {
    pub original: SharedFiles,
    plain: SharedFiles,
    sfo: String,
    secondary: Option<String>,
    baseline: Vec<Character>,
    pub view: View,
}
impl Session {
    pub fn open(folder: String, files: Files) -> Result<Self> {
        let files = files
            .into_iter()
            .map(|(name, bytes)| (name, bytes.into()))
            .collect();
        Self::open_shared(folder, files)
    }

    fn open_shared(folder: String, files: SharedFiles) -> Result<Self> {
        check(&files)?;
        let mut plain = files.clone();
        let sfo = files
            .keys()
            .find(|n| n.eq_ignore_ascii_case("param.sfo"))
            .ok_or_else(|| InvalidSave.error("No PARAM.SFO found"))?
            .clone();
        let mut warnings = vec![];
        let pfd = files
            .keys()
            .find(|n| n.eq_ignore_ascii_case("param.pfd"))
            .cloned();
        if let Some(key) = &pfd {
            let dir = pfd::Directory::parse(&plain.remove(key).unwrap())?;
            if !dir.intact {
                warnings.push("PFD table verification failed".into())
            }
            for n in dir.names() {
                if !protected(n) {
                    warnings.push(format!("Unrecognized protected file {n}"));
                }
                if !plain.keys().any(|k| n.eq_ignore_ascii_case(k)) {
                    warnings.push(format!("Missing {n}"))
                }
            }
            plain.retain(|n, data| {
                if protected(n) {
                    if let Err(msg) = dir.decrypt_shared(n, data) {
                        warnings.push(format!("{n} — {msg}"));
                        return n == &sfo;
                    }
                }
                true
            });
        }
        let account = sfo::account(&plain[&sfo])?;
        let profile = *plain[&sfo]
            .get(0x570)
            .ok_or_else(|| InvalidSave.error("Missing profile"))?;
        let mut slots = vec![];
        let mut failed = BTreeMap::new();
        let secondary = resolve(&files, 4);
        for i in 0..4 {
            let Some(file) = resolve(&files, i) else {
                continue;
            };
            match plain
                .get(&file)
                .ok_or_else(|| InvalidSave.error("Unreadable encrypted slot"))
                .and_then(|b| savefile::parse(b))
            {
                Ok(character) => slots.push(Slot {
                    id: i + 1,
                    file,
                    character,
                    dirty: false,
                }),
                Err(e) => {
                    failed.insert(i + 1, e.message);
                }
            }
        }
        if slots.is_empty() {
            return Err(InvalidSave.error("No valid save slots"));
        }
        if secondary
            .as_ref()
            .and_then(|n| plain.get(n))
            .is_none_or(|b| b.len() <= 0x24c + 320 * (slots.last().unwrap().id as usize - 1))
        {
            warnings.push("Missing or truncated shared character data".into())
        }
        let baseline = slots.iter().map(|s| s.character.clone()).collect();
        let extras = plain.keys().filter(|n| !game_file(n)).cloned().collect();
        Ok(Self {
            original: files,
            plain,
            sfo,
            secondary,
            baseline,
            view: View {
                folder,
                extras,
                slots,
                failed,
                warnings,
                account,
                profile,
                encrypted: pfd.is_some(),
                revision: 0,
            },
        })
    }
    pub fn verify(&self, revision: u32) -> Result<()> {
        if revision != self.view.revision {
            return Err(StaleRevision.error("Editor changed, refresh and retry"));
        }
        Ok(())
    }
    pub fn apply(&mut self, revision: u32, id: u8, edits: Vec<Edit>) -> Result<SlotUpdate> {
        self.verify(revision)?;
        let (i, slot) = self
            .view
            .slots
            .iter_mut()
            .enumerate()
            .find(|(_, s)| s.id == id)
            .ok_or_else(|| InvalidEdit.error("Unknown slot"))?;
        let b = &self.plain[&slot.file];
        let mut c = slot.character.clone();
        c.apply_edits(b, &self.baseline[i], edits)?;
        let rendered = c.render(b)?;
        slot.dirty = rendered != b.as_ref();
        slot.character = c;
        self.view.revision += 1;
        Ok(SlotUpdate {
            revision: self.view.revision,
            slot: slot.clone(),
        })
    }
    fn build_output(
        &self,
        req: &Request,
        recovery: bool,
        extras: Option<&[String]>,
        rng: &mut pfd::Random<'_>,
    ) -> Result<SharedFiles> {
        self.verify(req.revision)?;
        if !self.view.warnings.is_empty() && !recovery {
            return Err(RecoveryRequired.error("Cannot preserve every file. Use recovery export."));
        }
        let mut result = self.plain.clone();
        if let Some(included) = extras {
            if included.iter().any(|n| !self.view.extras.contains(n)) {
                return Err(InvalidEdit.error("Unknown extra file selected for export"));
            }
            result.retain(|name, _| game_file(name) || included.contains(name));
        }
        let metadata = result.get_mut(&self.sfo).unwrap();
        sfo::patch(metadata, req.profile, &req.account, req.encrypted)?;
        for slot in &self.view.slots {
            let primary = if slot.dirty {
                FileBytes::from(slot.character.render(&self.plain[&slot.file])?)
            } else {
                self.plain[&slot.file].clone()
            };
            if let Some(b) = self.secondary.as_ref().and_then(|n| result.get_mut(n)) {
                if let Err(e) = savefile::secondary(b, slot.id, &primary) {
                    if !recovery {
                        return Err(e);
                    }
                }
            }
            if slot.dirty {
                result.insert(slot.file.clone(), primary);
            }
        }
        if req.encrypted {
            let pfd = pfd::encrypt_save(&mut result, rng)?;
            let name = self
                .original
                .keys()
                .find(|n| n.eq_ignore_ascii_case("PARAM.PFD"))
                .cloned()
                .unwrap_or("PARAM.PFD".into());
            result.insert(name, pfd.into());
        }
        check(&result)?;
        Ok(result)
    }
    // Every output must reopen with the intended edits. Recovery can omit
    // unreadable files, but must preserve all characters the user could edit.
    fn prepare_output(
        &self,
        req: &Request,
        recovery: bool,
        extras: Option<&[String]>,
        rng: &mut pfd::Random<'_>,
    ) -> Result<Self> {
        let partial = recovery && !self.view.warnings.is_empty();
        let files = self.build_output(req, partial, extras, rng)?;
        let mut next = Self::open_shared(self.view.folder.clone(), files)
            .map_err(|e| VerificationFailed.error(format!("Reopening output failed. {e}")))?;
        let account = match &req.account {
            Some(s) if s.is_empty() => Some("0".repeat(32)),
            Some(s) => Some(s.to_ascii_lowercase()),
            None => self.view.account.clone(),
        };
        if next.view.profile != req.profile
            || next.view.account != account
            || next.view.encrypted != req.encrypted
        {
            return Err(VerificationFailed.error("Save metadata could not be verified"));
        }
        if !partial
            && (!next.view.warnings.is_empty()
                || next.view.failed != self.view.failed
                || next.view.slots.len() != self.view.slots.len())
        {
            return Err(VerificationFailed.error("Written slots could not be verified"));
        }
        for expected in &self.view.slots {
            let actual = next
                .view
                .slots
                .iter()
                .find(|s| s.id == expected.id && s.file == expected.file)
                .ok_or_else(|| VerificationFailed.error("Save slot selection changed"))?;
            expected
                .character
                .verify_saved(&actual.character, &self.plain[&expected.file])
                .map_err(|e| VerificationFailed.error(format!("Slot {} — {e}", expected.id)))?;
        }
        next.view.revision = self.view.revision + 1;
        Ok(next)
    }

    /// Install only after confirming the entire folder on disk.
    pub fn prepare_save(&self, req: &Request, rng: &mut pfd::Random<'_>) -> Result<Self> {
        self.prepare_output(req, false, None, rng)
    }

    pub fn output(
        &self,
        req: &Request,
        recovery: bool,
        rng: &mut pfd::Random<'_>,
    ) -> Result<Files> {
        // Callers requesting owned, writable bytes pay for a copy here only.
        let files = self.prepare_output(req, recovery, None, rng)?.original;
        Ok(files
            .into_iter()
            .map(|(name, bytes)| (name, Arc::unwrap_or_clone(bytes.0)))
            .collect())
    }

    pub fn export_zip(
        &self,
        req: &Request,
        recovery: bool,
        extras: &[String],
        rng: &mut pfd::Random<'_>,
    ) -> Result<Vec<u8>> {
        archive(
            &self
                .prepare_output(req, recovery, Some(extras), rng)?
                .original,
        )
    }
}
pub fn archive<T: Deref<Target = [u8]>>(files: &Files<T>) -> Result<Vec<u8>> {
    check(files)?;
    let mut zip = zip::ZipWriter::new(Cursor::new(vec![]));
    for (name, data) in files {
        zip.start_file(
            name,
            zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated),
        )
        .map_err(archive_error)?;
        zip.write_all(data)
            .map_err(zip::result::ZipError::from)
            .map_err(archive_error)?;
    }
    Ok(zip.finish().map_err(archive_error)?.into_inner())
}

fn archive_error(error: zip::result::ZipError) -> EditorError {
    Io.error(format!("Creating archive failed. {error}"))
}
