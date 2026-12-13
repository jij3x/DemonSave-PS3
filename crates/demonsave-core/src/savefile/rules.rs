//! Editor limits, batch semantics, inventory allocation and equipment links.
use super::{layout::*, row, Character, Edit, Row, Scalar};
use crate::{
    game_data::{group, lookup, CATALOG, WARPS},
    ErrorCode::InvalidEdit,
    Result,
};
use std::collections::BTreeMap;

impl Scalar {
    // Values outside the editor's limits can be preserved from an existing save.
    pub(super) fn word_value(&self, key: &str, original: u32) -> Result<u32> {
        if *self == Self::Number(f64::from(original)) {
            return Ok(original);
        }
        self.uint(CATALOG.maxima[key])
    }

    pub(super) fn float_value(&self, key: &str, original: u32) -> Result<f32> {
        let n = self.number()? as f32;
        if !n.is_finite() {
            return Err(InvalidEdit.error("Invalid float"));
        }
        if n.to_bits() != original
            && CATALOG
                .maxima
                .get(key)
                .is_some_and(|&max| !(0.0..=max as f32).contains(&n))
        {
            return Err(InvalidEdit.error("Hair color must be between 0 and 1"));
        }
        Ok(n)
    }

    pub(super) fn number(&self) -> Result<f64> {
        match self {
            Self::Number(x) if x.is_finite() => Ok(*x),
            _ => Err(InvalidEdit.error("Expected finite number")),
        }
    }
    pub(super) fn uint(&self, max: u32) -> Result<u32> {
        let n = self.number()?;
        if n.fract() != 0. || n < 0. || n > max as f64 {
            return Err(InvalidEdit.error(format!("Enter an integer between 0 and {max}")));
        }
        Ok(n as u32)
    }
}
// Export the same bounds the renderer uses. Absent bounds allow signed floats.
pub(crate) fn maxima() -> BTreeMap<String, u32> {
    let mut limits = BTreeMap::from([
        ("name".into(), NAME_UNITS as u32),
        ("profile".into(), u8::MAX as u32),
    ]);
    for &(key, pos, format) in FIELDS {
        let max = match format {
            Byte => u8::MAX as u32,
            Word if (0x80..=0xb8).contains(&pos) => 99,
            Word if matches!(key, "souls" | "soulMem") => 999_999_999,
            Word if key == "levelsPurchased" => 712,
            Word => u32::MAX,
            Float if key.starts_with("hair") => 1,
            _ => continue,
        };
        limits.insert(key.into(), max);
    }
    limits
}
impl Character {
    pub(super) fn equipped(&self, b: &[u8], id: usize, ptr: usize) -> u32 {
        let old = word(b, id);
        let index = word(b, ptr);
        if old == NONE || index == NONE {
            return old;
        }
        self.rows
            .iter()
            .find(|r| !r.added && r.ptr == index & 65535 && word(b, INV + 32 * r.pos + 4) == old)
            .map_or(old, |r| if r.deleted { NONE } else { r.item })
    }
    pub(super) fn sync(&mut self, b: &[u8]) {
        for &(k, p, q) in EQUIP {
            let id = self.equipped(b, p, q);
            let cat = match p {
                0x2a4..=0x2b0 => "armor",
                0x2b8 | 0x2bc => "rings",
                0x2c0.. => "goods",
                _ => "weapons",
            };
            let label = if id == NONE {
                "(none)".into()
            } else {
                lookup(cat, id)
                    .map(|x| x.name.clone())
                    .unwrap_or_else(|| format!("Unknown (0x{id:08X})"))
            };
            self.equipment.insert(k.into(), label);
        }
    }

    // Applied to a working copy. Only the completed batch needs link resolution.
    pub(crate) fn apply_edits(
        &mut self,
        b: &[u8],
        baseline: &Self,
        edits: Vec<Edit>,
    ) -> Result<()> {
        // A blank UI row has no persistent key until its item is selected.
        // Resolve edits to that row only within the atomic add transaction.
        let mut added = None;
        for mut edit in edits {
            if let Edit::Row { key, .. } = &mut edit {
                if key == "@added" {
                    *key = added
                        .clone()
                        .ok_or_else(|| InvalidEdit.error("No item added in this transaction"))?;
                }
            }
            let adding = matches!(edit, Edit::Add { .. });
            self.edit(baseline, edit)?;
            if adding {
                added = Some(self.rows.last().unwrap().key.clone());
            }
        }
        for r in self
            .rows
            .iter()
            .filter(|r| !r.deleted && group(r.group).maximum.is_some())
        {
            if (r.added
                || !baseline
                    .rows
                    .iter()
                    .any(|old| old.key == r.key && old.item == r.item))
                && self.rows.iter().any(|other| {
                    !other.deleted
                        && other.area == r.area
                        && other.group == r.group
                        && other.item == r.item
                        && other.key != r.key
                })
            {
                return Err(InvalidEdit.error("Item already present"));
            }
        }
        self.plan_inventory(baseline)?;
        self.sync(b);
        Ok(())
    }

    fn edit(&mut self, baseline: &Self, edit: Edit) -> Result<()> {
        match edit {
            Edit::Field { name, value } => {
                *self
                    .fields
                    .get_mut(&name)
                    .ok_or_else(|| InvalidEdit.error("Unknown field"))? = value;
            }
            Edit::Warp { index } => {
                let w = &WARPS["warps"][index as usize];
                for k in ["world", "block", "x", "y", "z", "rot"] {
                    self.fields.insert(
                        k.into(),
                        Scalar::Number(
                            w[k].as_f64()
                                .ok_or_else(|| InvalidEdit.error("Invalid warp"))?,
                        ),
                    );
                }
            }
            Edit::Add {
                area,
                group: id,
                item,
            } => {
                let g = CATALOG
                    .groups
                    .iter()
                    .find(|g| g.id == id)
                    .ok_or_else(|| InvalidEdit.error("Unknown group"))?;
                if !matches!(area.as_str(), "inventory" | "storage" | "spells")
                    || (area == "spells") != (g.category == "spells")
                {
                    return Err(InvalidEdit.error("Invalid list"));
                }
                let mut r = row(&area, 0, &g.category, item);
                if r.group != id {
                    return Err(InvalidEdit.error("Wrong group"));
                }
                r.change(item, false)?;
                r.key = format!("new-{}", self.serial);
                self.serial += 1;
                r.added = true;
                self.rows.push(r);
            }
            Edit::Row { key, field, value } => {
                let r = self
                    .rows
                    .iter_mut()
                    .find(|r| r.key == key && !r.deleted)
                    .ok_or_else(|| InvalidEdit.error("Invalid item"))?;
                let g = group(r.group);
                match field.as_str() {
                    "item" => r.change(value, true)?,
                    "count" => {
                        r.count = value.clamp(
                            1,
                            g.maximum.ok_or_else(|| InvalidEdit.error("Cannot stack"))?,
                        )
                    }
                    "durability" if g.durable && (r.area == "inventory" || value <= 65535) => {
                        r.durability = value
                    }
                    "index"
                        if r.area != "storage"
                            && value
                                <= if r.area == "spells" {
                                    u32::MAX
                                } else if g.split {
                                    255
                                } else {
                                    65535
                                } =>
                    {
                        r.index = value
                    }
                    "class" if r.area == "inventory" && g.split && value <= 255 => r.class = value,
                    "status" if r.area == "spells" && value < 4 => r.status = value,
                    _ => return Err(InvalidEdit.error("Invalid item value")),
                }
            }
            Edit::Delete { key } => {
                let i = self
                    .rows
                    .iter()
                    .position(|r| r.key == key)
                    .ok_or_else(|| InvalidEdit.error("Unknown row"))?;
                if self.rows[i].added {
                    self.rows.remove(i);
                } else {
                    // Deleting cancels edits to that row. Undo restores its original
                    // data, taking precedence over a replacement stack.
                    let mut original = baseline.rows[i].clone();
                    original.deleted = !self.rows[i].deleted;
                    if !original.deleted && group(original.group).maximum.is_some() {
                        for (j, other) in self.rows.iter_mut().enumerate() {
                            if j != i
                                && !other.deleted
                                && other.area == original.area
                                && other.group == original.group
                                && other.item == original.item
                            {
                                if !other.added {
                                    *other = baseline.rows[j].clone();
                                }
                                other.deleted = true;
                            }
                        }
                        self.rows.retain(|r| !(r.added && r.deleted));
                    }
                    self.rows[i] = original;
                }
            }
        }
        Ok(())
    }
    // A physical record and its durability index are independent. Only parsed,
    // live rows own either resource. Replan additions after deletes and undos.
    fn plan_inventory(&mut self, baseline: &Self) -> Result<()> {
        let mut occupied = [false; INVENTORY_LIMIT];
        let mut refs = [0u16; INVENTORY_LIMIT];
        for row in baseline.rows.iter().filter(|r| r.area == "inventory") {
            refs[row.ptr as usize] += 1;
        }
        for (row, old) in self.rows.iter().zip(&baseline.rows) {
            if row.area != "inventory" {
                continue;
            }
            let ptr = row.ptr as usize;
            if refs[ptr] > 1
                && (row.deleted || row.durability != old.durability || row.item != old.item)
            {
                return Err(InvalidEdit.error(format!(
                    "Cannot change {} because its durability index is shared",
                    row.key
                )));
            }
            if row.deleted {
                refs[ptr] -= 1;
            } else {
                occupied[row.pos] = true;
            }
        }
        let mut free = occupied
            .iter()
            .enumerate()
            .filter_map(|(i, used)| (!used).then_some(i));
        for row in self
            .rows
            .iter_mut()
            .filter(|r| r.area == "inventory" && r.added)
        {
            let pos = free
                .next()
                .ok_or_else(|| InvalidEdit.error("Inventory full"))?;
            let ptr = if refs[pos] == 0 {
                pos
            } else {
                refs.iter()
                    .position(|&n| n == 0)
                    .ok_or_else(|| InvalidEdit.error("No free durability index"))?
            };
            refs[ptr] = 1;
            row.pos = pos;
            row.ptr = ptr as u32;
        }
        Ok(())
    }
}
impl Row {
    fn change(&mut self, item: u32, existing: bool) -> Result<()> {
        let g = group(self.group);
        let choice = lookup(&g.category, item)
            .filter(|c| c.group == self.group && c.selectable)
            .ok_or_else(|| InvalidEdit.error("Invalid item"))?;
        let same_base = existing
            && self.area == "storage"
            && choice.base_id.is_some()
            && lookup(&g.category, self.item).is_some_and(|old| old.base_id == choice.base_id);
        self.item = item;
        if g.durable && !same_base {
            self.durability = choice.durability.unwrap_or(200)
        }
        Ok(())
    }
}

pub(super) fn validate_name(s: &str) -> Result<()> {
    if s.encode_utf16().count() > NAME_UNITS || s.chars().any(char::is_control) {
        return Err(InvalidEdit.error("Name must fit 16 UTF-16 units with no control characters"));
    }
    Ok(())
}
