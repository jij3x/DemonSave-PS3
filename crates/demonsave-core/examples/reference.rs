//! Emit synthetic fixtures for offline interoperability checks.
use demonsave_core::*;
use savefile::{Edit, Scalar};
fn main() {
    let mut s = Session::open("BLUS30443".into(), test_support::fixture(false).0).unwrap();
    let mut catalog = serde_json::to_value(&*game_data::CATALOG).unwrap();
    let mut count = std::collections::HashMap::new();
    catalog["items"].as_array_mut().unwrap().retain(|x| {
        let n = count.entry(x["group"].as_u64().unwrap()).or_insert(0);
        *n += 1;
        *n <= 20
    });
    println!("{}", serde_json::json!({"view":s.view,"catalog":catalog}));
    if let Some(path) = std::env::args().nth(1) {
        s.apply(
            0,
            1,
            vec![Edit::Field {
                name: "name".into(),
                value: Scalar::Text("Rust 测试".into()),
            }],
        )
        .unwrap();
        if std::env::args().nth(2).as_deref() == Some("--ui") {
            // Use known catalog IDs for the visual comparison. The format
            // fixture deliberately contains unknown items and hair styles.
            for slot in s.view.slots.clone() {
                let mut edits = vec![Edit::Field {
                    name: "hairstyle".into(),
                    value: Scalar::Number(500100.0),
                }];
                for (i, row) in slot.character.rows.iter().enumerate() {
                    let choice = game_data::CATALOG
                        .items
                        .iter()
                        .filter(|c| c.group == row.group && c.selectable)
                        .nth(i)
                        .unwrap();
                    edits.push(Edit::Row {
                        key: row.key.clone(),
                        field: "item".into(),
                        value: choice.id,
                    });
                }
                s.apply(s.view.revision, slot.id, edits).unwrap();
            }
        }
        for encrypted in [true, false] {
            let dir = std::path::Path::new(&path).join(encrypted.to_string());
            std::fs::create_dir_all(&dir).unwrap();
            let files = s
                .output(
                    &Request {
                        revision: s.view.revision,
                        profile: 23,
                        account: s.view.account.clone(),
                        encrypted,
                    },
                    false,
                    &mut |b| {
                        b.fill(7);
                        Ok(())
                    },
                )
                .unwrap();
            for (n, b) in files {
                std::fs::write(dir.join(n), b).unwrap()
            }
        }
    }
}
