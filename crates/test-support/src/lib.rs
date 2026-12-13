use serde_json::Value;
use std::{collections::BTreeMap, io::Read};
pub fn fixture(encrypted: bool) -> (BTreeMap<String, Vec<u8>>, Value) {
    let data: &[u8] = if encrypted {
        include_bytes!("../encrypted.json.gz")
    } else {
        include_bytes!("../plain.json.gz")
    };
    let mut s = String::new();
    flate2::read::GzDecoder::new(data)
        .read_to_string(&mut s)
        .unwrap();
    let mut v: Value = serde_json::from_str(&s).unwrap();
    (
        v["files"]
            .as_object()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), hex::decode(v.as_str().unwrap()).unwrap()))
            .collect(),
        v["models"].take(),
    )
}
