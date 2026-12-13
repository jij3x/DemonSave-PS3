use demonsave_core::{game_data::*, savefile::*, *};
use test_support::fixture;
fn sample() -> Files {
    fixture(false).0
}
fn open() -> Session {
    Session::open("sample".into(), sample()).unwrap()
}
fn bytes() -> Vec<u8> {
    sample().remove("USER.DAT").unwrap()
}
fn apply(s: &mut Session, e: Edit) -> Result<()> {
    s.apply(s.view.revision, 1, vec![e]).map(|_| ())
}
fn field(name: &str, v: Scalar) -> Edit {
    Edit::Field {
        name: name.into(),
        value: v,
    }
}
fn row(key: &str, field: &str, value: u32) -> Edit {
    Edit::Row {
        key: key.into(),
        field: field.into(),
        value,
    }
}
fn delete(k: &str) -> Edit {
    Edit::Delete { key: k.into() }
}
fn item(group: u8) -> u32 {
    CATALOG
        .items
        .iter()
        .find(|c| c.group == group && c.selectable)
        .unwrap()
        .id
}
fn add(area: &str, group: u8) -> Edit {
    Edit::Add {
        area: area.into(),
        group,
        item: item(group),
    }
}
fn save(s: &Session) -> Files {
    s.output(
        &Request {
            revision: s.view.revision,
            profile: 83,
            account: s.view.account.clone(),
            encrypted: false,
        },
        false,
        &mut |_| unreachable!(),
    )
    .unwrap()
}
#[test]
fn all_fields() {
    let mut s = open();
    let initial = s.view.slots[0].character.clone();
    let mut batch = vec![];
    for (k, v) in &initial.fields {
        let new = match v {
            Scalar::Flag(x) => Scalar::Flag(!x),
            Scalar::Text(_) => Scalar::Text("文😀".into()),
            Scalar::Number(x) => Scalar::Number(if *x == 1. { 0. } else { 1. }),
        };
        batch.push(field(k, new));
    }
    s.apply(0, 1, batch).unwrap();
    let f = save(&s);
    let t = Session::open("test".into(), f.clone()).unwrap();
    assert_eq!(s.view.slots[0].character, t.view.slots[0].character);
    assert_eq!(s.view.slots[1].character, t.view.slots[1].character);
    assert_eq!(f["04USER.DAT"][0x24c], 1);
    assert_eq!(&f["04USER.DAT"][0x21d..0x23d], &f["USER.DAT"][0xd5..0xf5]);
    assert_eq!(f, save(&t));
    for i in 0..CATALOG.warps.len() {
        apply(&mut s, Edit::Warp { index: i as u32 }).unwrap()
    }
}
#[test]
fn invalid_edits_are_atomic() {
    let mut s = open();
    let bad = [
        field("name", Scalar::Text("😀".repeat(9))),
        field("name", Scalar::Text("a\0".into())),
        field("name", Scalar::Flag(false)),
        field("vit", Scalar::Number(100.)),
        field("hairR", Scalar::Number(2.)),
        field("souls", Scalar::Number(1000000000.)),
        field("block", Scalar::Number(256.)),
        field("x", Scalar::Number(f64::MAX)),
        field("y", Scalar::Number(f64::INFINITY)),
        field("maxHP", Scalar::Number(-1.)),
        field("gender", Scalar::Number(1.5)),
        field("archSealed", Scalar::Number(1.)),
        field("slot", Scalar::Number(0.)),
        Edit::Warp { index: u32::MAX },
        add("spells", 1),
        Edit::Add {
            area: "inventory".into(),
            group: 250,
            item: 0,
        },
        Edit::Add {
            area: "inventory".into(),
            group: 1,
            item: 0xfffffaaa,
        },
        row("inventory-0", "status", 4),
        row("spells-0", "class", 256),
        row("inventory-0", "count", 1),
        row("inventory-0", "item", item(2)),
        delete("bad"),
        row("missing", "index", 0),
    ];
    for e in bad {
        assert!(
            s.apply(0, 1, vec![field("vit", Scalar::Number(30.)), e.clone()])
                .is_err(),
            "{e:?}"
        );
        assert!(!s.view.slots[0].dirty)
    }
    assert!(s.apply(1, 1, vec![]).is_err());
    assert!(s.apply(0, 5, vec![]).is_err());
}
#[test]
fn inventory_storage_spells() {
    let mut s = open();
    for edit in [
        row("inventory-0", "item", item(1)),
        row("inventory-0", "class", 14),
        row("inventory-0", "index", 16),
        row("inventory-0", "durability", 84),
        row("inventory-4", "count", 130),
        row("storage-0", "durability", 320),
        row("spells-0", "status", 3),
        row("spells-0", "index", 7),
        row("spells-0", "item", item(7)),
    ] {
        apply(&mut s, edit).unwrap()
    }
    let t = Session::open("".into(), save(&s)).unwrap();
    assert_eq!(s.view.slots[0].character, t.view.slots[0].character);
    for k in ["inventory-1", "storage-0", "spells-1"] {
        apply(&mut s, delete(k)).unwrap();
        apply(&mut s, delete(k)).unwrap();
        apply(&mut s, delete(k)).unwrap()
    }
    let mut added = vec![];
    for g in &CATALOG.groups {
        for area in if g.id == 7 {
            vec!["spells"]
        } else {
            vec!["inventory", "storage"]
        } {
            let action = add(area, g.id);
            apply(&mut s, action.clone()).unwrap();
            if g.maximum.is_some() {
                assert!(apply(&mut s, action).is_err())
            }
            let key = s.view.slots[0].character.rows.last().unwrap().key.clone();
            if g.id == 4 {
                apply(&mut s, row(&key, "count", 1000)).unwrap()
            }
            added.push((area, g.id, item(g.id)))
        }
    }
    apply(&mut s, add("inventory", 5)).unwrap();
    let key = s.view.slots[0].character.rows.last().unwrap().key.clone();
    apply(&mut s, delete(&key)).unwrap();
    let out = save(&s);
    let t = Session::open("".into(), out).unwrap();
    let rows = &t.view.slots[0].character.rows;
    for (area, group, id) in added {
        assert!(
            rows.iter().any(|r| r.area == area
                && r.group == group
                && r.item == id
                && (group != 4 || r.count == 999)),
            "missing {area} {group}"
        );
    }
}
#[test]
fn equipment_identity() {
    let mut f = sample();
    let b = f.get_mut("USER.DAT").unwrap();
    b.copy_within(0x2e0..0x2e4, 0x28c);
    b.copy_within(0x2e8..0x2ec, 0x238);
    b.copy_within(0x2e0..0x2e4, 0x300);
    let mut s = Session::open("".into(), f).unwrap();
    apply(&mut s, delete("inventory-1")).unwrap();
    assert_eq!(
        &save(&s)["USER.DAT"][0x28c..0x290],
        &s.original["USER.DAT"][0x28c..0x290]
    );
    apply(&mut s, delete("inventory-0")).unwrap();
    assert_eq!(&save(&s)["USER.DAT"][0x28c..0x290], &[255; 4]);
    apply(&mut s, delete("inventory-0")).unwrap();
    apply(&mut s, row("inventory-0", "item", item(1))).unwrap();
    assert_eq!(&save(&s)["USER.DAT"][0x28c..0x290], &item(1).to_be_bytes())
}
#[test]
fn boundaries() {
    let b = bytes();
    for len in [0, 1, 8192, 0x21fff] {
        assert!(parse(&b[..len]).is_err())
    }
    for (p, v) in [
        (0x170, 0),
        (0x2d4, 2049),
        (0x2dc, 0xfff),
        (0x2e8, 2048),
        (0x1ebec, 2049),
        (0x143e8, 513),
        (0x14368, 0x7fc00000),
        (0x1ebf0, 0xff800000),
        (0x21ae3, 0x7f800000),
    ] {
        let mut f = b.clone();
        f[p..p + 4].copy_from_slice(&u32::to_be_bytes(v));
        assert!(parse(&f).is_err(), "{p:x}")
    }
    let mut f = b[..0x22000].to_vec();
    f[0x21ae1..0x21ae3].fill(255);
    assert!(parse(&f).is_err());
    assert!(secondary(&mut [], 0, &b).is_err());
    assert!(secondary(&mut [], 1, &b).is_err());
    for (area, offset, stride, count) in [
        ("storage", 0x14be8, 20, 2048),
        ("inventory", 0x2dc, 32, 2048),
    ] {
        let mut s = sample();
        let f = s.get_mut("USER.DAT").unwrap();
        if area == "storage" {
            f[0x1ebec..0x1ebf0].copy_from_slice(&(count as u32).to_be_bytes());
            f[offset..offset + count * stride].fill(0);
        } else {
            f[0x2d4..0x2d8].copy_from_slice(&(count as u32).to_be_bytes());
            f[offset + 7 * stride..offset + 8 * stride].fill(0);
        }
        for i in 8..count {
            f[offset + i * stride..offset + (i + 1) * stride].fill(0)
        }
        let mut session = Session::open("".into(), s).unwrap();
        let mut failed = false;
        for _ in 0..12 {
            if apply(&mut session, add(area, 1)).is_err() {
                failed = true;
                break;
            }
        }
        assert!(failed)
    }
}
#[test]
fn database() {
    assert_eq!(CATALOG.classes.len(), 10);
    assert_eq!(CATALOG.warps[0], "Nexus");
    assert_eq!(CATALOG.hairstyles[&0x7a120], "Shaved (1)");
    assert_eq!(lookup("weapons", 0x2710).unwrap().name, "Dagger");
    assert!(lookup("bad", 0).is_none());
    for g in &CATALOG.groups {
        for c in CATALOG.items.iter().filter(|x| x.group == g.id) {
            assert_eq!(lookup(&g.category, c.id).unwrap().name, c.name);
            assert_eq!(classify(&g.category, c.id), c.group);
            if c.level.is_some() {
                assert!(c.base.is_some() && c.path.is_some())
            }
        }
    }
}

#[test]
fn storage_ignores_stale_tail_and_preserves_upgrades() {
    let mut files = sample();
    let raw = files.get_mut("USER.DAT").unwrap();
    let start = 0x14be8;
    // A real save had a valid-looking item immediately past the active count.
    let stale = start + 4 * 20;
    raw.copy_within(start..start + 20, stale);
    let mut s = Session::open("".into(), files).unwrap();
    let before = save(&s);
    assert_eq!(
        &before["USER.DAT"][stale..stale + 20],
        &s.original["USER.DAT"][stale..stale + 20]
    );
    for (group, base, upgrade) in [(1, 10000, 10055), (2, 150000, 150025), (3, 130000, 130025)] {
        s.apply(
            s.view.revision,
            1,
            vec![
                Edit::Add {
                    area: "storage".into(),
                    group,
                    item: base,
                },
                row("@added", "durability", 42),
                row("@added", "item", upgrade),
            ],
        )
        .unwrap();
    }
    let saved = save(&s);
    assert_eq!(
        &saved["USER.DAT"][start..stale],
        &before["USER.DAT"][start..stale]
    );
    let reopened = Session::open("".into(), saved).unwrap();
    let added: Vec<_> = reopened.view.slots[0]
        .character
        .rows
        .iter()
        .filter(|r| r.area == "storage")
        .skip(4)
        .map(|r| (r.item, r.durability))
        .collect();
    assert_eq!(added, [(10055, 42), (150025, 42), (130025, 42)]);
    assert!(apply(&mut s, row("@added", "count", 1)).is_err());
}

#[test]
fn restore_stack_removes_replacement_and_resets_changes() {
    let mut files = sample();
    let b = files.get_mut("USER.DAT").unwrap();
    b[0x14be8 + 3 * 20 + 4..0x14be8 + 3 * 20 + 8]
        .copy_from_slice(&(0x40000000 | item(9)).to_be_bytes());
    let mut s = Session::open("".into(), files).unwrap();
    let before = save(&s);
    apply(&mut s, row("storage-3", "count", 30)).unwrap();
    apply(&mut s, delete("storage-3")).unwrap();
    apply(&mut s, add("storage", 9)).unwrap();
    apply(&mut s, delete("storage-3")).unwrap();
    assert!(!s.view.slots[0].dirty);
    assert_eq!(save(&s), before);
    apply(&mut s, delete("storage-3")).unwrap();
    apply(&mut s, row("inventory-4", "item", item(9))).unwrap();
    apply(&mut s, delete("storage-3")).unwrap();
    assert!(!s.view.slots[0].character.rows.iter().any(|r| r.deleted));
}

#[test]
fn upgrade_menus_resolve_every_valid_variant() {
    assert_eq!(CATALOG.bases.len(), 89);
    let mut offered = std::collections::BTreeSet::new();
    for b in &CATALOG.bases {
        assert_eq!(
            lookup("weapons", b.default_item).unwrap().base_id,
            Some(b.id)
        );
        assert!(b.paths.windows(2).all(|p| p[0].id < p[1].id));
        if b.paths.is_empty() {
            offered.insert(b.default_item);
        }
        for path in &b.paths {
            assert!(!path.note.is_empty());
            for &(level, id) in &path.levels {
                let c = lookup("weapons", id).unwrap();
                assert_eq!(
                    (c.base_id, c.path_id, c.level, c.group),
                    (Some(b.id), Some(path.id), Some(level), b.group)
                );
                assert!(offered.insert(id));
            }
        }
    }
    for c in CATALOG.items.iter().filter(|c| c.group <= 3) {
        assert_eq!(offered.contains(&c.id), c.selectable && c.base_id.is_some());
    }
}

#[test]
fn inventory_allocates_from_live_records_and_preserves_equipment() {
    for gap in [false, true] {
        let mut files = sample();
        let b = files.get_mut("USER.DAT").unwrap();
        let first = 0x2dc;
        b.copy_within(first + 4..first + 8, 0x28c);
        b.copy_within(first + 12..first + 16, 0x238);
        if gap {
            // Slot 1 is physically vacant, but durability index 1 is live.
            b.copy_within(first + 32..first + 64, first + 7 * 32);
            b[first + 32..first + 64].fill(255);
        }
        let stale = first + if gap { 8 } else { 7 } * 32;
        b.copy_within(first..first + 32, stale);
        b[stale + 4..stale + 8].copy_from_slice(&10001u32.to_be_bytes());
        let mut session = Session::open("test".into(), files).unwrap();
        let gear = session.view.slots[0].character.equipment.clone();
        apply(&mut session, add("inventory", 1)).unwrap();
        for encrypted in [false, true] {
            let req = Request {
                profile: 7,
                account: None,
                revision: 1,
                encrypted,
            };
            let next = session
                .prepare_save(&req, &mut |b| {
                    b.fill(7);
                    Ok(())
                })
                .unwrap();
            let c = &next.view.slots[0].character;
            assert_eq!(c.equipment, gear);
            assert_eq!(c.rows.iter().filter(|r| r.area == "inventory").count(), 8);
            assert!(c
                .rows
                .iter()
                .any(|r| r.area == "inventory" && r.item == 10000));
            assert!(!c.rows.iter().any(|r| r.item == 10001));
            assert!(c
                .rows
                .iter()
                .any(|r| r.item == 65539 && r.durability == 201));
        }
    }
}

#[test]
fn shared_inventory_pointer_rejects_ambiguous_changes_only() {
    let mut files = sample();
    files.get_mut("USER.DAT").unwrap()[0x308..0x30c].fill(0);
    let mut s = Session::open("test".into(), files).unwrap();
    for edit in [
        row("inventory-0", "durability", 25),
        row("inventory-1", "durability", 25),
        delete("inventory-0"),
    ] {
        assert!(apply(&mut s, edit).is_err());
        assert_eq!(s.view.revision, 0);
    }
    apply(&mut s, field("name", Scalar::Text("Kept".into()))).unwrap();
    assert_eq!(
        &save(&s)["USER.DAT"][0x2dc..0x31c],
        &s.original["USER.DAT"][0x2dc..0x31c]
    );
}

#[test]
fn limits_preserve_legacy_values_but_reject_new_ones() {
    let mut files = sample();
    let b = files.get_mut("USER.DAT").unwrap();
    b[0xcc..0xd0].copy_from_slice(&750u32.to_be_bytes());
    b[0x143f0..0x143f4].copy_from_slice(&100u32.to_be_bytes());
    let mut s = Session::open("test".into(), files).unwrap();
    for bad in [
        field("levelsPurchased", Scalar::Number(713.)),
        field("soulMem", Scalar::Number(1_000_000_000.)),
        Edit::Add {
            area: "spells".into(),
            group: 7,
            item: 100,
        },
        row("spells-1", "item", 100),
    ] {
        assert!(apply(&mut s, bad).is_err());
    }
    apply(&mut s, field("soulMem", Scalar::Number(999_999_999.))).unwrap();
    let out = save(&s);
    assert_eq!(&out["USER.DAT"][0xcc..0xd0], &750u32.to_be_bytes());
    assert_eq!(&out["USER.DAT"][0x143f0..0x143f4], &100u32.to_be_bytes());
    apply(&mut s, field("levelsPurchased", Scalar::Number(712.))).unwrap();
}
