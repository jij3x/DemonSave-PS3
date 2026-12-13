use demonsave_core::*;
use test_support::fixture;

#[test]
fn prepare_save_verifies_output_and_preserves_the_live_session() {
    let source = Session::open("sample".into(), fixture(false).0).unwrap();
    let options = Request {
        account: source.view.account.clone(),
        profile: 24,
        encrypted: true,
        revision: 0,
    };
    let next = source
        .prepare_save(&options, &mut |b| {
            b.fill(6);
            Ok(())
        })
        .unwrap();
    assert_eq!(next.view.revision, 1);
    assert_eq!(next.view.profile, 24);
    assert!(next.view.encrypted && next.view.warnings.is_empty());
    assert_eq!(source.view.revision, 0);
    assert!(!source.original.contains_key("PARAM.PFD"));
}
#[test]
fn reference() {
    for encrypted in [false, true] {
        let (files, models) = fixture(encrypted);
        let s = Session::open("Test".into(), files).unwrap();
        assert!(s.view.warnings.is_empty(), "{:?}", s.view.warnings);
        for (i, slot) in s.view.slots.iter().enumerate() {
            for (k, v) in &slot.character.fields {
                let actual = serde_json::to_value(v).unwrap();
                let expected = k.split('.').fold(&models[i], |m, k| &m[k]);
                assert!(
                    actual == *expected
                        || actual.is_number() && actual.as_f64() == expected.as_f64(),
                    "{k} {actual} {expected}"
                );
            }
        }
        for mode in [true, false] {
            let req = Request {
                profile: 12,
                account: s.view.account.clone(),
                encrypted: mode,
                revision: 0,
            };
            let output = s
                .output(&req, false, &mut |b| {
                    b.fill(5);
                    Ok(())
                })
                .unwrap();
            let reopened = Session::open("Test".into(), output).unwrap();
            assert!(reopened.view.warnings.is_empty());
            assert_eq!(reopened.view.profile, 12);
            for (a, b) in s.view.slots.iter().zip(&reopened.view.slots) {
                assert_eq!(a.character, b.character)
            }
        }
    }
}
#[test]
fn independent_slots() {
    use savefile::{Edit, Scalar};
    let source = fixture(false).0;
    for ids in [vec![1, 2, 3], vec![4], vec![1, 3], vec![1, 2, 3, 4]] {
        let mut files = source.clone();
        for i in 1..=4 {
            if !ids.contains(&i) {
                let suffix = if i == 1 {
                    "USER.DAT".into()
                } else {
                    format!("0{}USER.DAT", i - 1)
                };
                for p in ["", "1", "2"] {
                    files.remove(&format!("{p}{suffix}"));
                }
            }
        }
        let mut s = Session::open("sample".into(), files).unwrap();
        assert_eq!(s.view.slots.iter().map(|s| s.id).collect::<Vec<_>>(), ids);
        for &id in &ids {
            let name = ["", "0123456789abcdef", "りんご", "", "😀"][id as usize];
            let mut edits = vec![
                Edit::Field {
                    name: "name".into(),
                    value: Scalar::Text(name.into()),
                },
                Edit::Field {
                    name: "world".into(),
                    value: Scalar::Number(id as f64),
                },
                Edit::Field {
                    name: "maxHP".into(),
                    value: Scalar::Number((u32::MAX - id as u32 + 1) as f64),
                },
            ];
            for (key, field) in [
                ("inventory-0", "index"),
                ("storage-0", "durability"),
                ("spells-0", "index"),
            ] {
                edits.push(Edit::Row {
                    key: key.into(),
                    field: field.into(),
                    value: id as u32 - 1,
                })
            }
            s.apply(s.view.revision, id, edits).unwrap();
        }
        let opts = Request {
            revision: s.view.revision,
            account: Some("12".repeat(16)),
            profile: 255,
            encrypted: true,
        };
        let output = s
            .output(&opts, false, &mut |b| {
                b.fill(93);
                Ok(())
            })
            .unwrap();
        let t = Session::open("read".into(), output).unwrap();
        assert_eq!(t.view.account, opts.account);
        assert_eq!(t.view.profile, 255);
        for (a, b) in s.view.slots.iter().zip(&t.view.slots) {
            assert_eq!(a.character, b.character)
        }
        let output = t
            .output(
                &Request {
                    revision: 0,
                    profile: 0,
                    account: Some("00".repeat(16)),
                    encrypted: false,
                },
                false,
                &mut |_| unreachable!(),
            )
            .unwrap();
        let sec = &output["04USER.DAT"];
        for &id in &ids {
            let p = (id as usize - 1) * 320;
            assert_eq!(sec[p + 0x24c], id);
            let file = resolve(&output, id - 1).unwrap();
            assert_eq!(&sec[p + 0x21d..p + 0x23d], &output[&file][0xd5..0xf5]);
        }
    }
}
#[test]
fn reference_catalog() {
    use game_data::*;
    use serde_json::{json, Value};
    let entries: Vec<Value> =
        serde_json::from_str(include_str!("../../test-support/catalog.json")).unwrap();
    assert_eq!(
        entries.len(),
        CATALOG.items.len() + CATALOG.hairstyles.len()
    );
    for entry in entries {
        let cat = entry[0].as_str().unwrap();
        let id = entry[1].as_u64().unwrap() as u32;
        if cat == "hairstyles" {
            assert_eq!(entry[2], CATALOG.hairstyles[&id]);
            continue;
        }
        let choice = lookup(cat, id).unwrap();
        assert_eq!(
            entry,
            json!([
                cat,
                id,
                choice.name,
                choice.durability,
                choice.base,
                choice.path,
                choice.level
            ])
        );
    }
}

#[test]
fn prepared_saves_reuse_unchanged_buffers_and_leave_the_original_intact() {
    let mut files = fixture(false).0;
    files.insert("extra.bin".into(), vec![23; 1024 * 1024]);
    let extra = files["extra.bin"].as_ptr();
    let mut s = Session::open("sample".into(), files).unwrap();
    assert_eq!(extra, s.original["extra.bin"].as_ptr());
    let update = s
        .apply(
            0,
            1,
            vec![savefile::Edit::Field {
                name: "name".into(),
                value: savefile::Scalar::Text("Changed".into()),
            }],
        )
        .unwrap();
    let payload = serde_json::to_value(&update).unwrap();
    assert_eq!(payload.as_object().unwrap().len(), 2);
    assert_eq!(payload["revision"], 1);
    assert_eq!(payload["slot"]["id"], 1);
    assert_eq!(payload["slot"]["character"]["fields"]["name"], "Changed");

    let options = Request {
        account: s.view.account.clone(),
        profile: s.view.profile,
        encrypted: false,
        revision: update.revision,
    };
    let next = s.prepare_save(&options, &mut |_| unreachable!()).unwrap();
    for (name, bytes) in &s.original {
        let shared = bytes.as_ptr() == next.original[name].as_ptr();
        assert_eq!(
            shared,
            !matches!(name.as_str(), "USER.DAT" | "04USER.DAT"),
            "{name}"
        );
    }
    assert_ne!(
        &s.original["USER.DAT"][0xd5..0xf5],
        &next.original["USER.DAT"][0xd5..0xf5]
    );
    let encrypted = next
        .prepare_save(
            &Request {
                revision: next.view.revision,
                encrypted: true,
                ..options
            },
            &mut |out| {
                out.fill(6);
                Ok(())
            },
        )
        .unwrap();
    assert_eq!(extra, encrypted.original["extra.bin"].as_ptr());
}
