//! Playwright transport. Keep only the picker and disk side effects simulated.
//! Every edit, save conversion, and archive runs in the production Rust core.
use demonsave_core::{game_data::CATALOG, *};
use serde_json::{from_value, json, Value};
use std::io::{self, BufRead};
fn run(s: &mut Session, input: Value) -> Result<Value> {
    let args = &input["args"];
    match input["command"].as_str().unwrap() {
        "open_save" => Ok(json!(s.view)),
        "get_editor_data" => Ok(json!(*CATALOG)),
        "apply_edits" => Ok(json!(s.apply(
            from_value(args["revision"].clone()).unwrap(),
            from_value(args["id"].clone()).unwrap(),
            from_value(args["edits"].clone()).unwrap()
        )?)),
        "save" | "export_zip" => {
            let options = from_value(args["options"].clone()).unwrap();
            let mut rng = |b: &mut [u8]| {
                b.fill(7);
                Ok(())
            };
            if input["command"] == "export_zip" {
                let extras: Vec<String> = from_value(args["extras"].clone()).unwrap_or_default();
                let zip = s.export_zip(&options, args["recovery"] == true, &extras, &mut rng)?;
                return Ok(json!(zip.starts_with(b"PK")));
            }
            *s = s.prepare_save(&options, &mut rng)?;
            Ok(json!(s.view))
        }
        _ => Ok(Value::Null),
    }
}
fn main() {
    // Optional read-only reference folder. "Save" continues to reopen bytes in memory.
    let mut s = if let Some(path) = std::env::args_os().nth(1) {
        let dir = std::path::Path::new(&path);
        let mut files = Files::new();
        for entry in std::fs::read_dir(dir).unwrap() {
            let entry = entry.unwrap();
            if entry.file_type().unwrap().is_file() {
                files.insert(
                    entry.file_name().into_string().unwrap(),
                    std::fs::read(entry.path()).unwrap(),
                );
            }
        }
        Session::open(
            dir.file_name().unwrap().to_string_lossy().into_owned(),
            files,
        )
    } else {
        Session::open("BLUS30443".into(), test_support::fixture(false).0)
    }
    .unwrap();
    for line in io::stdin()
        .lock()
        .lines()
        .map_while(std::result::Result::ok)
    {
        let response = run(&mut s, serde_json::from_str(&line).unwrap());
        println!("{}", serde_json::to_string(&response).unwrap())
    }
}
