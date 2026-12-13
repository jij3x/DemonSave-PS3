use demonsave_core::*;
use std::io::{Cursor, Read};
use test_support::fixture;
fn rng(b: &mut [u8]) -> Result<()> {
    b.fill(0x86);
    Ok(())
}
fn open(f: Files) -> Result<Session> {
    Session::open(String::new(), f)
}
fn options(s: &Session, encrypted: bool) -> Request {
    Request {
        encrypted,
        profile: 127,
        account: s.view.account.clone(),
        revision: s.view.revision,
    }
}
#[test]
fn cryptography() {
    assert_eq!(
        hex::encode(crypto::hash(&[0xb; 20], b"Hi There")),
        "b617318655057264e28bc0b6fb378c8ef146be00"
    );
    for len in [0, 1, 15, 16, 17, 31, 32, 127, 128, 256, 131071] {
        let mut bytes: Vec<_> = (0..len).map(|i| i as u8).collect();
        let orig = bytes.clone();
        crypto::transform(&[0; 16], &mut bytes, true);
        assert_eq!(bytes.len() % 16, 0);
        crypto::transform(&[0; 16], &mut bytes, false);
        assert_eq!(orig, &bytes[..len]);
        assert!(bytes[len..].iter().all(|x| *x == 0));
        let copy = bytes.clone();
        crypto::cbc(&[0; 16], &mut bytes, true);
        crypto::cbc(&[0; 16], &mut bytes, false);
        assert_eq!(copy, bytes)
    }
}
#[test]
fn pfd_tables() {
    use pfd::Directory;
    let f = fixture(true).0;
    let b = &f["PARAM.PFD"];
    for len in [0, 1, 32, 96, 119, 120, 160, 1500] {
        assert!(Directory::parse(&b[..len]).is_err())
    }
    for i in [0, 8, 96, 104, 112] {
        let mut v = b.clone();
        v[i] = 255;
        assert!(Directory::parse(&v).is_err())
    }
    let mut v = b.clone();
    v[15] = 3;
    assert!(!Directory::parse(&v).unwrap().intact);
    let mut v = b.clone();
    v[32] ^= 1;
    assert!(!Directory::parse(&v).unwrap().intact);
    let base = 120 + 8 * 114;
    let mut v = b.clone();
    v[base + 8] = 0;
    assert!(Directory::parse(&v).is_err());
    let mut v = b.clone();
    v.copy_within(base + 8..base + 73, base + 272 + 8);
    assert!(Directory::parse(&v).is_err());
    let mut v = b.clone();
    v[base..base + 8].fill(0);
    assert!(Directory::parse(&v).is_err());
    let mut v = b.clone();
    v[120..base].fill(255);
    assert!(Directory::parse(&v).is_err());
    let mut files: Files = (0..67).map(|i| (format!("{i}USER.DAT"), vec![i])).collect();
    assert!(pfd::encrypt(&mut files, &mut rng).is_err());
    files.pop_first();
    files.pop_first();
    let orig = files.clone();
    let bytes = pfd::encrypt(&mut files, &mut rng).unwrap();
    let d = Directory::parse(&bytes).unwrap();
    assert!(d.intact);
    for (n, b) in &mut files {
        d.decrypt(n, b).unwrap()
    }
    assert_eq!(orig, files);
    let mut f = Files::from([("x".repeat(60) + "USER.DAT", vec![])]);
    assert!(pfd::encrypt(&mut f, &mut rng).is_err());
}
#[test]
fn sfo_fields() {
    let f = fixture(false).0;
    let mut b = f["PARAM.SFO"].clone();
    let account = Some("ABCDEF0123456789".repeat(2));
    sfo::patch(&mut b, 255, &account, true).unwrap();
    assert_eq!(
        sfo::account(&b).unwrap(),
        Some("abcdef0123456789".repeat(2))
    );
    sfo::patch(&mut b, 0, &Some(String::new()), false).unwrap();
    assert_eq!(sfo::account(&b).unwrap().unwrap(), "0".repeat(32));
    assert!(sfo::patch(&mut b, 0, &Some("xx".into()), true).is_err());
    for i in [0, 8, 12, 16, 20, 24, 28, 32] {
        let mut v = b.clone();
        v[i..i + 4].fill(255);
        assert!(sfo::index(&v).is_err(), "{i}")
    }
    for i in 0..20 {
        assert!(sfo::index(&b[..i]).is_err())
    }
    let mut minimal = vec![0; 0x600];
    minimal[..4].copy_from_slice(b"\0PSF");
    assert_eq!(sfo::account(&minimal).unwrap(), None);
    sfo::patch(&mut minimal, 1, &None, true).unwrap();
    assert_eq!(minimal[0x570], 1);
    assert!(sfo::patch(&mut minimal[..24], 1, &None, true).is_err());
}
#[test]
fn metadata_errors_distinguish_invalid_input_from_invalid_files() {
    let mut sfo = fixture(false).0.remove("PARAM.SFO").unwrap();
    let err = sfo::patch(&mut sfo, 0, &Some("abc".into()), false).unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidEdit);

    let mut minimal = vec![0; 0x600];
    minimal[..4].copy_from_slice(b"\0PSF");
    let error = sfo::patch(&mut minimal, 0, &Some(String::new()), false).unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidSave);
    let short = Files::from([("PARAM.SFO".into(), minimal[..20].to_vec())]);
    assert_eq!(open(short).err().unwrap().message, "Missing profile");

    // One truncated ACCOUNT_ID field, then two malformed key names.
    minimal[8] = 36;
    minimal[12] = 47;
    minimal[16] = 1;
    minimal[36..47].copy_from_slice(b"ACCOUNT_ID\0");
    assert_eq!(
        sfo::account(&minimal).unwrap_err().code,
        ErrorCode::InvalidSave
    );
    minimal[36] = 0xff;
    assert_eq!(
        sfo::index(&minimal).unwrap_err().message,
        "Invalid SFO name"
    );
    minimal[46] = 1;
    assert_eq!(
        sfo::index(&minimal).unwrap_err().message,
        "Unterminated SFO key"
    );
}

#[test]
fn folder_limits() {
    for name in ["", ".", "..", "../x", "a/b", "a\\b", "A:B", "a\0"] {
        assert!(check(&Files::from([(name.into(), vec![])])).is_err())
    }
    assert!(check(&Files::from([("a".into(), vec![]), ("A".into(), vec![])])).is_err());
    assert!(check(&Files::from([("a".into(), vec![0; MAX_FILE + 1])])).is_err());
    let big: Files = (0..5).map(|i| (i.to_string(), vec![0; MAX_FILE])).collect();
    assert!(check(&big).is_err());
    assert!(open(Files::new()).is_err());
}
#[test]
fn recovery() {
    let f = fixture(true).0;
    for file in ["2USER.DAT", "04USER.DAT", "PARAM.SFO"] {
        let mut files = f.clone();
        files.get_mut(file).unwrap()[98] ^= 1;
        if file == "PARAM.SFO" {
            files = f.clone();
            files.get_mut(file).unwrap()[0x570] ^= 1
        }
        let s = open(files).unwrap();
        assert!(!s.view.warnings.is_empty());
        for encrypted in [false, true] {
            let req = options(&s, encrypted);
            assert!(s.output(&req, false, &mut rng).is_err());
            let out = s.output(&req, true, &mut rng).unwrap();
            assert!(out.contains_key("USER.DAT"));
            assert_eq!(out.contains_key("PARAM.PFD"), encrypted);
        }
    }
    let mut files = f.clone();
    files.remove("2USER.DAT");
    assert!(!open(files).unwrap().view.warnings.is_empty());
    let mut files = f;
    files.get_mut("USER.DAT").unwrap()[0] ^= 1;
    assert!(open(files).is_err());
    let mut files = fixture(false).0;
    files.insert("04USER.DAT".into(), vec![0; 3]);
    let s = open(files).unwrap();
    assert!(s.output(&options(&s, false), true, &mut rng).is_ok());
}
#[test]
fn rotations() {
    for i in 0..=4 {
        let suffix = if i == 0 {
            "user.dat".into()
        } else {
            format!("0{i}user.dat")
        };
        let variants = ["", "1", "2"].map(|x| format!("{x}{suffix}"));
        for (mask, index) in [(1, 0), (2, 1), (4, 2), (3, 1), (5, 0), (6, 2), (7, 0)] {
            let files = variants
                .iter()
                .enumerate()
                .filter(|(j, _)| mask & (1 << j) != 0)
                .map(|(_, n)| (n.clone(), vec![]))
                .collect();
            assert_eq!(resolve(&files, i).unwrap(), variants[index])
        }
    }
    let mut f = fixture(false).0;
    f.insert("03USER.DAT".into(), vec![0; 0x40000]);
    f.remove("203USER.DAT");
    f.insert("103USER.DAT".into(), f["USER.DAT"].clone());
    assert_eq!(open(f.clone()).unwrap().view.slots.len(), 4);
    f.remove("103USER.DAT");
    let s = open(f).unwrap();
    assert_eq!(s.view.failed.len(), 1);
    assert_eq!(s.view.slots.len(), 3);
    assert_eq!(
        s.output(&options(&s, false), false, &mut rng).unwrap()["03USER.DAT"],
        vec![0; 0x40000]
    )
}
#[test]
fn zip_and_repeated_saves() {
    assert!(archive(&Files::from([("n".repeat(65536), vec![])])).is_err());
    let mut f = fixture(false).0;
    f.insert("ICON0.PNG".into(), vec![32; 32768]);
    let mut s = open(f).unwrap();
    for encrypted in [false, true, true, false] {
        let files = s.output(&options(&s, encrypted), false, &mut rng).unwrap();
        let zip = archive(&files).unwrap();
        assert_eq!(&zip[..2], b"PK");
        let mut reader = zip::ZipArchive::new(Cursor::new(zip)).unwrap();
        assert_eq!(reader.len(), files.len());
        for (name, bytes) in &files {
            let mut v = vec![];
            let mut entry = reader.by_name(name).unwrap();
            entry.read_to_end(&mut v).unwrap();
            assert_eq!(&v, bytes);
            if name == "ICON0.PNG" {
                assert!(entry.compressed_size() < 1000)
            }
        }
        s = open(files).unwrap();
        assert_eq!(s.view.slots.len(), 4);
        assert_eq!(s.view.encrypted, encrypted);
    }
}

#[test]
fn zip_only_includes_selected_extras_and_keeps_original_files() {
    let mut files = fixture(false).0;
    for name in ["memo.txt", "PRIVATEUSER.DAT", "icon0.PNG", "extra.zip"] {
        files.insert(name.to_owned(), vec![1, 2, 3]);
    }
    let s = open(files.clone()).unwrap();
    assert_eq!(s.view.extras, ["PRIVATEUSER.DAT", "extra.zip", "memo.txt"]);
    for encrypted in [false, true] {
        let req = options(&s, encrypted);
        for extras in [vec![], vec!["memo.txt".to_owned()]] {
            let zip = s.export_zip(&req, false, &extras, &mut rng).unwrap();
            let mut reader = zip::ZipArchive::new(Cursor::new(zip)).unwrap();
            let mut exported = Files::new();
            for i in 0..reader.len() {
                let mut entry = reader.by_index(i).unwrap();
                entry
                    .read_to_end(exported.entry(entry.name().to_owned()).or_default())
                    .unwrap();
            }
            assert_eq!(exported.contains_key("memo.txt"), !extras.is_empty());
            assert_eq!(exported["icon0.PNG"], [1, 2, 3]);
            assert!(!exported.contains_key("extra.zip"));
            assert!(!exported.contains_key("PRIVATEUSER.DAT"));
            let reopened = open(exported).unwrap();
            assert!(reopened.view.warnings.is_empty());
            assert_eq!(reopened.view.encrypted, encrypted);
            assert_eq!(reopened.view.slots.len(), 4);
        }
        assert!(s
            .export_zip(&req, false, &["not-in-save".into()], &mut rng)
            .is_err());
        let saved = s.prepare_save(&req, &mut rng).unwrap();
        assert_eq!(*saved.original["memo.txt"], [1, 2, 3]);
        assert_eq!(*saved.original["PRIVATEUSER.DAT"], [1, 2, 3]);
        assert_eq!(saved.view.extras, s.view.extras);
    }
    assert_eq!(s.original.len(), files.len());
    for (name, bytes) in files {
        assert_eq!(*s.original[&name], bytes);
    }
}

#[test]
fn verification_rejects_mismatched_character_on_save_and_export() {
    let mut s = open(fixture(false).0).unwrap();
    s.view.slots[0]
        .character
        .equipment
        .insert("ring1".into(), "Unrelated".into());
    for encrypted in [false, true] {
        let opts = options(&s, encrypted);
        for error in [
            s.prepare_save(&opts, &mut rng).err().unwrap(),
            s.export_zip(&opts, false, &[], &mut rng).unwrap_err(),
            s.export_zip(&opts, true, &[], &mut rng).unwrap_err(),
        ] {
            assert_eq!(error.code, ErrorCode::VerificationFailed);
            assert!(error.to_string().contains("Slot 1"));
        }
    }
}

#[test]
fn verification_checks_slot_identity_and_revision_before_publishing() {
    let mut s = open(fixture(false).0).unwrap();
    let req = options(&s, false);
    let err = s.apply(1, 1, vec![]).err().unwrap();
    assert_eq!(err.code, ErrorCode::StaleRevision);
    assert_eq!(s.view.revision, 0);
    s.view.slots[0].id = 2;
    let err = s.prepare_save(&req, &mut rng).err().unwrap();
    assert_eq!(err.code, ErrorCode::VerificationFailed);
    assert_eq!(
        s.export_zip(&req, false, &[], &mut rng).unwrap_err().code,
        err.code
    );
}

#[test]
fn recovery_still_verifies_the_editable_slots() {
    let mut files = fixture(false).0;
    files.remove("04USER.DAT");
    let mut s = open(files).unwrap();
    let req = options(&s, false);
    assert_eq!(
        s.export_zip(&req, false, &[], &mut rng).unwrap_err().code,
        ErrorCode::RecoveryRequired
    );
    assert!(s.export_zip(&req, true, &[], &mut rng).is_ok());
    // Simulate a writer silently losing an intended edit.
    s.view.slots[1].character.rows[0].count += 1;
    for encrypted in [false, true] {
        let req = options(&s, encrypted);
        let error = s.export_zip(&req, true, &[], &mut rng).unwrap_err();
        assert_eq!(error.code, ErrorCode::VerificationFailed);
        assert!(error.message.contains("Slot 2"));
    }
}
