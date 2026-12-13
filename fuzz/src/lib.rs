use demonsave_core::{savefile::*, *};
use std::sync::LazyLock;
static FIX: LazyLock<Files> = LazyLock::new(|| test_support::fixture(false).0);
fn random(b: &mut [u8]) -> Result<()> {
    b.fill(44);
    Ok(())
}
pub fn exercise(name: &str, b: &[u8]) {
    if b.len() > MAX_FILE {
        return;
    }
    match name {
        "crypto" => {
            let mut x = b.to_vec();
            crypto::transform(&[13; 16], &mut x, true);
            crypto::transform(&[13; 16], &mut x, false);
            assert_eq!(b, &x[..b.len()]);
        }
        "sfo" => {
            let _ = sfo::index(b);
        }
        "sfofields" => {
            let mut x = b.to_vec();
            if let Ok(account) = sfo::account(b) {
                let _ = sfo::patch(&mut x, 1, &account, true);
            }
        }
        "readsave" => {
            let _ = parse(b);
        }
        "roundtrip" => {
            if let Ok(c) = parse(b) {
                assert_eq!(c.render(b).unwrap(), b)
            }
        }
        "pfd" => {
            let _ = pfd::Directory::parse(b);
        }
        "pfdserialize" => {
            if let Ok(dir) = pfd::Directory::parse(b) {
                let mut files = Files::new();
                for n in dir.names() {
                    files.insert(n.clone(), vec![]);
                }
                if let Ok(bytes) = pfd::encrypt(&mut files, &mut random) {
                    assert!(pfd::Directory::parse(&bytes).unwrap().intact)
                }
            }
        }
        "pfdcreate" | "savefolder" => {
            let mut f = Files::from([("USER.DAT".into(), b.to_vec())]);
            if name == "pfdcreate" {
                for n in b.iter().take(60) {
                    f.insert(format!("{n}USER.DAT"), vec![*n]);
                }
            }
            let orig = f.clone();
            let bytes = pfd::encrypt(&mut f, &mut random).unwrap();
            let p = pfd::Directory::parse(&bytes).unwrap();
            assert!(p.intact);
            for (n, v) in &mut f {
                p.decrypt(n, v).unwrap()
            }
            assert_eq!(f, orig)
        }
        "saveapi" => blueprint(b.first().copied().unwrap_or_default()),
        "pipeline" | "encexport" => {
            let mut files = folder(1);
            files.insert("USER.DAT".into(), b.to_vec());
            if let Ok(s) = Session::open(String::new(), files) {
                if name == "encexport" {
                    round_trip(s, false);
                }
            }
        }
        _ => unreachable!(),
    }
}

fn folder(slots: u8) -> Files {
    let mut f = Files::new();
    for name in ["PARAM.SFO", "04USER.DAT"] {
        f.insert(name.into(), FIX[name].clone());
    }
    for i in 0..slots {
        let n = resolve(&FIX, i).unwrap();
        f.insert(n.clone(), FIX[&n].clone());
    }
    f
}

fn blueprint(selector: u8) {
    let mode = selector & 7;
    let mut files = folder(match mode {
        1 | 5 | 6 => 2,
        2 => 4,
        _ => 1,
    });
    match mode {
        3 => {
            files.insert("1USER.DAT".into(), vec![0; 0x40000]);
            files.insert("2USER.DAT".into(), files["USER.DAT"].clone());
        }
        4 => {
            files.remove("04USER.DAT");
        }
        6 => {
            files.insert("ICON0.PNG".into(), vec![42; 512]);
            files.insert("PIC1.PNG".into(), vec![21; 512]);
        }
        _ => {}
    }
    if selector & 128 != 0 {
        let bytes = pfd::encrypt(&mut files, &mut random).unwrap();
        files.insert("PARAM.PFD".into(), bytes);
    }
    if mode == 5 {
        files.get_mut("USER.DAT").unwrap().fill(0)
    }
    if mode == 7 {
        files.remove("PARAM.SFO");
    }
    let session = Session::open(String::new(), files);
    if mode == 7 {
        assert!(session.is_err());
        return;
    }
    let s = session.unwrap();
    if mode == 5 {
        assert!(s.view.failed.contains_key(&1))
    }
    round_trip(s, selector & 64 != 0);
}
fn round_trip(mut session: Session, in_place: bool) {
    for encrypted in [true, false] {
        let req = Request {
            encrypted,
            account: session.view.account.clone(),
            profile: 42,
            revision: 0,
        };
        let result = session.output(&req, false, &mut random);
        if !session.view.warnings.is_empty() {
            assert!(result.is_err());
            return;
        }
        let out = result.unwrap();
        if !in_place {
            assert!(archive(&out).unwrap().starts_with(b"PK"))
        }
        let next = Session::open(String::new(), out).unwrap();
        assert_eq!(next.view.encrypted, encrypted);
        assert_eq!(next.view.slots.len(), session.view.slots.len());
        for (a, b) in session.view.slots.iter().zip(&next.view.slots) {
            assert_eq!(a.character, b.character)
        }
        session = next;
    }
}
