use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::LazyLock;
use ts_rs::TS;

#[derive(Clone, Serialize, Deserialize, TS)]
pub struct Choice {
    pub id: u32,
    pub name: String,
    pub note: String,
    pub group: u8,
    pub durability: Option<u32>,
    pub base: Option<String>,
    pub path: Option<String>,
    pub level: Option<u8>,
    pub selectable: bool,
    pub base_id: Option<u32>,
    pub path_id: Option<u32>,
}
#[derive(Serialize, TS)]
pub struct UpgradePath {
    pub id: u32,
    pub name: String,
    pub note: String,
    /// (level, resolved save item ID), in menu order.
    pub levels: Vec<(u8, u32)>,
}
#[derive(Serialize, TS)]
pub struct BaseWeapon {
    pub id: u32,
    pub group: u8,
    pub name: String,
    pub note: String,
    pub default_item: u32,
    pub paths: Vec<UpgradePath>,
}
#[derive(Serialize, TS)]
pub struct Group {
    pub id: u8,
    pub category: String,
    pub label: String,
    pub maximum: Option<u32>,
    pub durable: bool,
    pub split: bool,
}
#[derive(Serialize, TS)]
pub struct Catalog {
    pub maxima: BTreeMap<String, u32>,
    pub groups: Vec<Group>,
    pub items: Vec<Choice>,
    pub bases: Vec<BaseWeapon>,
    pub storage_limit: usize,
    pub classes: Vec<String>,
    pub hairstyles: BTreeMap<u32, String>,
    pub statuses: Vec<String>,
    pub genders: Vec<String>,
    pub tendencies: Vec<String>,
    pub warps: Vec<String>,
    pub worlds: BTreeMap<String, String>,
}
macro_rules! data {
    ($name:literal) => {
        serde_json::from_str::<Value>(include_str!(concat!("../data/", $name, ".json"))).unwrap()
    };
}
pub static WARPS: LazyLock<Value> = LazyLock::new(|| data!("warps"));
pub static CATALOG: LazyLock<Catalog> = LazyLock::new(|| {
    let types = data!("rel-types");
    let upgrades = data!("rel-upgrades");
    let mut items = vec![];
    let mut groups = vec![];
    for id in [1, 2, 3, 4, 6, 9, 10, 11, 12, 5, 8, 7] {
        let category = match id {
            5 => "armor",
            8 => "rings",
            7 => "spells",
            9..=12 => "goods",
            _ => "weapons",
        };
        let label = match id {
            10 => "Consum.",
            11 => "Soul",
            _ => types["types"][id.to_string()]["name"].as_str().unwrap(),
        }
        .into();
        groups.push(Group {
            id,
            category: category.into(),
            label,
            maximum: match id {
                4 => Some(999),
                9..=12 => Some(99),
                _ => None,
            },
            split: matches!(category, "weapons" | "armor"),
            durable: matches!(id, 1..=3 | 5 | 6),
        });
    }
    for data in [
        data!("weapons"),
        data!("armors"),
        data!("goods"),
        data!("rings"),
        data!("spells"),
    ] {
        for (key, v) in data["items"].as_object().unwrap() {
            let id = hex_id(key);
            let r = &v["upgrade_ref"];
            let base = &upgrades["base_weapons"][r[0].to_string()];
            let path = &upgrades["paths"][r[1].to_string()];
            items.push(Choice {
                id,
                name: v["name"].as_str().unwrap().into(),
                note: v["note"]
                    .as_str()
                    .or_else(|| base["note"].as_str())
                    .unwrap_or_default()
                    .into(),
                group: v["type"][0].as_u64().unwrap() as u8,
                durability: v["durability"]
                    .as_u64()
                    .or_else(|| base["durability"].as_u64())
                    .map(|v| v as u32),
                base: base["name"].as_str().map(String::from),
                path: path["name"].as_str().map(String::from),
                level: r[2].as_u64().map(|x| x as u8),
                // The armor table omits durability on bare slots and NPC pieces.
                selectable: v["type"][1] != 0
                    && v["selectable"] != false
                    && (v["type"][0] != 5 || v["durability"].is_u64()),
                base_id: r[0].as_u64().map(|id| id as u32),
                path_id: r[1].as_u64().map(|id| id as u32),
            });
        }
    }
    let hairstyles = data!("hairstyles")["hairstyles"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(k, v)| (hex_id(k), v["name"].as_str().unwrap().into()))
        .collect();
    Catalog {
        maxima: crate::savefile::maxima(),
        groups,
        bases: upgrade_menus(&items, &upgrades),
        storage_limit: STORAGE_LIMIT,
        items,
        classes: serde_json::from_value(data!("class")["classes"].take()).unwrap(),
        hairstyles,
        genders: ["Female", "Male"].map(String::from).to_vec(),
        tendencies: ["Boletaria", "Stonefang", "Latria", "Shrine", "Defilement"]
            .map(String::from)
            .to_vec(),
        statuses: ["Unavailable", "Unknown", "Known", "Memorized"]
            .map(String::from)
            .to_vec(),
        warps: WARPS["warps"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["name"].as_str().unwrap().into())
            .collect(),
        worlds: serde_json::from_value(WARPS["world_names"].clone()).unwrap(),
    }
});
pub const STORAGE_LIMIT: usize = 2048;

// Preserve first appearance in the original item list, including weapons
// without upgrades. Every selectable level refers to an actual item.
fn upgrade_menus(items: &[Choice], upgrades: &Value) -> Vec<BaseWeapon> {
    let mut bases: Vec<BaseWeapon> = Vec::new();
    for item in items.iter().filter(|c| c.selectable) {
        let Some(id) = item.base_id else { continue };
        if bases.iter().any(|b| b.id == id) {
            continue;
        }
        let def = &upgrades["base_weapons"][id.to_string()];
        let mut paths = Vec::new();
        for pid in def["path_ids"].as_array().into_iter().flatten() {
            let path_id = pid.as_u64().unwrap() as u32;
            let path = &upgrades["paths"][pid.to_string()];
            let mut levels: Vec<_> = items
                .iter()
                .filter(|c| c.selectable && c.base_id == Some(id) && c.path_id == Some(path_id))
                .map(|c| (c.level.unwrap(), c.id))
                .collect();
            levels.sort_unstable();
            paths.push(UpgradePath {
                id: path_id,
                name: path["name"].as_str().unwrap().into(),
                note: path["note"].as_str().unwrap().into(),
                levels,
            });
        }
        paths.sort_by_key(|p| p.id);
        bases.push(BaseWeapon {
            id,
            group: item.group,
            name: def["name"].as_str().unwrap().into(),
            note: def["note"].as_str().unwrap_or_default().into(),
            default_item: paths.first().map_or(item.id, |p| p.levels[0].1),
            paths,
        });
    }
    bases
}
fn hex_id(k: &str) -> u32 {
    u32::from_str_radix(k.trim_start_matches("0x"), 16).unwrap()
}
static INDEX: LazyLock<BTreeMap<(&str, u32), &Choice>> = LazyLock::new(|| {
    let mut index = BTreeMap::new();
    for item in &CATALOG.items {
        let cat = group(item.group).category.as_str();
        assert!(index.insert((cat, item.id), item).is_none());
    }
    index
});
pub fn lookup(category: &str, id: u32) -> Option<&'static Choice> {
    INDEX.get(&(category, id)).copied()
}
pub fn group(id: u8) -> &'static Group {
    CATALOG
        .groups
        .iter()
        .find(|g| g.id == id)
        .expect("backend-validated group")
}
pub fn classify(category: &str, id: u32) -> u8 {
    lookup(category, id).map(|v| v.group).unwrap_or_else(|| {
        CATALOG
            .groups
            .iter()
            .find(|g| g.category == category)
            .unwrap()
            .id
    })
}
