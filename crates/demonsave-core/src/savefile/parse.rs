//! Decode the active records, leaving unreferenced bytes in the source.
use super::{layout::*, row, Character, Scalar};
use crate::{game_data::STORAGE_LIMIT, ErrorCode::InvalidSave, Result};
use std::collections::BTreeMap;

pub fn parse(b: &[u8]) -> Result<Character> {
    let mut values = BTreeMap::new();
    for (k, p, t) in fields(b)? {
        let v = match t {
            Byte => Scalar::Number(b[p].into()),
            Word => Scalar::Number(word(b, p).into()),
            Float => {
                let x = f32::from_bits(word(b, p));
                if !x.is_finite() {
                    return Err(InvalidSave.error("Non-finite float"));
                }
                Scalar::Number(x as f64)
            }
            Bit(mask) => Scalar::Flag((b[p] & mask != 0) ^ (k == "archSealed")),
        };
        values.insert(k.to_string(), v);
    }
    values.insert("name".into(), Scalar::Text(name(b)));
    let mut rows = vec![];
    let mut left = word(b, 0x2d4);
    for i in 0..INVENTORY_LIMIT {
        if left == 0 {
            break;
        }
        let p = INV + i * 32;
        let typ = word(b, p);
        if typ == NONE {
            continue;
        }
        let cat = CATEGORIES
            .iter()
            .find(|(_, t)| *t == typ)
            .ok_or_else(|| InvalidSave.error("Unknown inventory type"))?
            .0;
        let mut r = row("inventory", i, cat, word(b, p + 4));
        r.count = word(b, p + 8);
        r.ptr = word(b, p + 12);
        if r.ptr as usize >= INVENTORY_LIMIT {
            return Err(InvalidSave.error("Invalid item pointer"));
        }
        r.durability = word(b, DUR + r.ptr as usize * 8);
        if matches!(cat, "weapons" | "armor") {
            r.class = b[p + 16].into();
            r.index = b[p + 17].into()
        } else {
            r.index = half(b, p + 16)
        }
        rows.push(r);
        left -= 1;
    }
    if left != 0 {
        return Err(InvalidSave.error("Invalid inventory count"));
    }
    left = word(b, 0x1ebec);
    for i in 0..STORAGE_LIMIT {
        if left == 0 {
            break;
        }
        let p = DEP + i * 20;
        let Some(&(cat, _)) = CATEGORIES.iter().find(|(_, t)| *t >> 24 == b[p + 4] as u32) else {
            continue;
        };
        let mut r = row("storage", i, cat, word(b, p + 4) & 0xffffff);
        r.count = b[p + 12] as u32 + ((b[p + 13] >> 6) as u32) * 256;
        r.durability = half(b, p + 18);
        rows.push(r);
        left -= 1;
    }
    if left != 0 {
        return Err(InvalidSave.error("Invalid storage count"));
    }
    let spells = word(b, SPELL - 4) as usize;
    // Records past the storage start cannot be safely edited.
    if spells > (DEP - SPELL) / 16 {
        return Err(InvalidSave.error("Invalid spell count"));
    }
    for i in 0..spells {
        let p = SPELL + 16 * i;
        let mut r = row("spells", i, "spells", word(b, p + 4));
        r.status = word(b, p);
        r.index = word(b, p + 8);
        rows.push(r)
    }
    let mut c = Character {
        rows,
        fields: values,
        equipment: BTreeMap::new(),
        serial: 0,
    };
    c.sync(b);
    Ok(c)
}
