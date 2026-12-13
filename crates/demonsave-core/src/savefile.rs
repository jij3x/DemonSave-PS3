//! The USER.DAT model and the semantic comparison used after serialization.
mod layout;
mod parse;
mod rules;
mod write;

pub use parse::parse;
pub(crate) use rules::maxima;
pub use write::secondary;

use crate::{game_data::classify, ErrorCode::VerificationFailed, Result};
use layout::{fields, Float, NONE};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum Scalar {
    Number(f64),
    Text(String),
    Flag(bool),
}
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
pub struct Row {
    pub key: String,
    pub area: String,
    pub group: u8,
    pub item: u32,
    pub count: u32,
    pub durability: u32,
    pub class: u32,
    pub index: u32,
    pub status: u32,
    pub deleted: bool,
    pub added: bool,
    #[serde(skip)]
    pos: usize,
    #[serde(skip)]
    ptr: u32,
}
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
pub struct Character {
    pub fields: BTreeMap<String, Scalar>,
    pub rows: Vec<Row>,
    pub equipment: BTreeMap<String, String>,
    #[serde(skip)]
    serial: u32,
}
#[derive(Clone, Debug, Deserialize, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Edit {
    Field {
        name: String,
        value: Scalar,
    },
    Warp {
        index: u32,
    },
    Add {
        area: String,
        group: u8,
        item: u32,
    },
    Row {
        key: String,
        field: String,
        value: u32,
    },
    Delete {
        key: String,
    },
}
fn row(area: &str, pos: usize, category: &str, item: u32) -> Row {
    Row {
        key: format!("{area}-{pos}"),
        area: area.into(),
        pos,
        group: classify(category, item),
        item,
        count: 1,
        durability: 0,
        status: 0,
        index: 0,
        class: 0,
        deleted: false,
        added: false,
        ptr: NONE,
    }
}
impl Character {
    // Compare actual save data while allowing for float32 precision, temporary
    // UI keys and the compaction of ordered storage and spell records.
    pub(crate) fn verify_saved(&self, saved: &Self, original: &[u8]) -> Result<()> {
        for (key, _, format) in fields(original)? {
            let value = &self.fields[key];
            let matches = match format {
                Float => saved.fields[key] == Scalar::Number(value.number()? as f32 as f64),
                _ => saved.fields[key] == *value,
            };
            if !matches {
                return Err(VerificationFailed.error(format!("Field {key} did not round-trip")));
            }
        }
        if self.fields["name"] != saved.fields["name"] || self.equipment != saved.equipment {
            return Err(VerificationFailed.error("Character name or equipment did not round-trip"));
        }
        let mut expected: Vec<_> = self.rows.iter().filter(|r| !r.deleted).collect();
        expected.sort_by_key(|r| match r.area.as_str() {
            "inventory" => (0, r.pos),
            "storage" => (1, 0),
            _ => (2, 0),
        });
        if expected.len() != saved.rows.len() {
            return Err(VerificationFailed.error("Item count changed"));
        }
        for (r, actual) in expected.into_iter().zip(&saved.rows) {
            let mut row = r.clone();
            row.key.clone_from(&actual.key);
            row.added = false;
            if row.area != "inventory" {
                row.pos = actual.pos;
            }
            if row != *actual {
                return Err(VerificationFailed.error(format!("Item {} did not round-trip", r.key)));
            }
        }
        Ok(())
    }
}
