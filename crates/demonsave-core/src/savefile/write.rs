//! Patch the original buffer, preserving unrelated fields, flags and padding.
use super::{layout::*, rules::validate_name, Character, Scalar};
use crate::{
    game_data::{group, CATALOG, STORAGE_LIMIT},
    ErrorCode::{InvalidEdit, InvalidSave},
    Result,
};

fn put(b: &mut [u8], p: usize, x: u32) {
    b[p..p + 4].copy_from_slice(&x.to_be_bytes())
}
fn short(b: &mut [u8], p: usize, x: u32) {
    b[p..p + 2].copy_from_slice(&(x as u16).to_be_bytes())
}
fn write_name(b: &mut [u8], s: &str) -> Result<()> {
    validate_name(s)?;
    b[..32].fill(0);
    for (chunk, c) in b.as_chunks_mut::<2>().0.iter_mut().zip(s.encode_utf16()) {
        chunk.copy_from_slice(&c.to_le_bytes())
    }
    Ok(())
}

impl Character {
    pub fn render(&self, original: &[u8]) -> Result<Vec<u8>> {
        let mut b = original.to_vec();
        for (k, p, t) in fields(original)? {
            let value = &self.fields[k];
            match t {
                Byte => b[p] = value.uint(CATALOG.maxima[k])? as u8,
                Word => {
                    let n = value.word_value(k, word(&b, p))?;
                    if word(&b, p) != n {
                        put(&mut b, p, n);
                        if (0x80..=0xb8).contains(&p) {
                            put(&mut b, p - 4, n)
                        }
                    }
                }
                Float => {
                    let n = value.float_value(k, word(&b, p))?;
                    if word(&b, p) != n.to_bits() {
                        put(&mut b, p, n.to_bits());
                        if (0x1ebf8..=0x1ec20).contains(&p) {
                            put(&mut b, p + 4, n.to_bits())
                        }
                    }
                }
                Bit(mask) => {
                    let Scalar::Flag(v) = value else {
                        return Err(InvalidEdit.error("Expected flag"));
                    };
                    if *v ^ (k == "archSealed") {
                        b[p] |= mask
                    } else {
                        b[p] &= !mask
                    }
                }
            }
        }
        let Scalar::Text(s) = &self.fields["name"] else {
            return Err(InvalidEdit.error("Invalid name"));
        };
        if s != &name(original) {
            write_name(&mut b[0xd5..], s)?
        }
        for &(_, p, q) in EQUIP {
            let n = self.equipped(original, p, q);
            if n != word(original, p) {
                put(&mut b, p, n);
                if n == NONE {
                    put(&mut b, q, NONE)
                }
            }
        }
        self.write_rows(&mut b, original)?;
        Ok(b)
    }
    fn write_rows(&self, b: &mut [u8], original: &[u8]) -> Result<()> {
        let mut counts = [0u32; 3];
        // Bytes beyond the active count can contain stale records, even if
        // their type and flags look valid. Repack live storage records on
        // insert/delete, preserving each record's order, flags and padding.
        let repack = self
            .rows
            .iter()
            .any(|r| r.area == "storage" && (r.added || r.deleted));
        if repack {
            for record in b[DEP..DEP + 20 * STORAGE_LIMIT].as_chunks_mut::<20>().0 {
                record.copy_from_slice(&[
                    0, 0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255,
                    255,
                ]);
            }
        }
        for r in self
            .rows
            .iter()
            .filter(|r| r.deleted && r.area == "inventory")
        {
            let p = INV + 32 * r.pos;
            b[p..p + 32].fill(255);
            put(b, DUR + r.ptr as usize * 8, 0)
        }
        for r in self.rows.iter().filter(|r| !r.deleted) {
            let g = group(r.group);
            let typ = CATEGORIES
                .iter()
                .find(|(c, _)| *c == g.category)
                .map_or(0, |x| x.1);
            match r.area.as_str() {
                "inventory" => {
                    let ptr = r.ptr;
                    let p = INV + r.pos * 32;
                    if r.added {
                        b[p..p + 32].fill(0);
                        put(b, p + 12, ptr);
                        short(b, p + 18, ptr);
                        put(b, p + 20, 0x1000000);
                    }
                    put(b, p, typ);
                    put(b, p + 4, r.item);
                    put(b, p + 8, r.count);
                    short(b, p + 16, r.class * 256 + r.index);
                    if g.durable || r.added {
                        put(b, DUR + ptr as usize * 8, r.durability)
                    }
                    counts[0] += 1;
                }
                "storage" => {
                    let slot = if repack { counts[1] as usize } else { r.pos };
                    if slot >= STORAGE_LIMIT {
                        return Err(InvalidEdit.error("Storage full"));
                    }
                    let p = DEP + slot * 20;
                    if r.added {
                        b[p..p + 20].fill(0);
                        b[p + 13] = 33;
                        put(b, p + 8, slot as u32);
                    } else if repack {
                        let src = DEP + r.pos * 20;
                        b[p..p + 20].copy_from_slice(&original[src..src + 20]);
                    }
                    if r.item > 0xffffff {
                        return Err(InvalidEdit.error("Invalid storage item"));
                    }
                    put(b, p + 4, typ | r.item);
                    b[p + 12] = r.count as u8;
                    b[p + 13] = (b[p + 13] & 63) | ((r.count >> 8) as u8) << 6;
                    short(b, p + 18, r.durability);
                    counts[1] += 1;
                }
                _ => {
                    let p = SPELL + counts[2] as usize * 16;
                    if p + 16 > DEP && (r.added || r.pos != counts[2] as usize) {
                        return Err(InvalidEdit.error("Spell table overlaps storage"));
                    }
                    let misc = if r.added {
                        0
                    } else {
                        word(b, SPELL + r.pos * 16 + 12)
                    };
                    put(b, p, r.status);
                    put(b, p + 4, r.item);
                    put(b, p + 8, r.index);
                    put(b, p + 12, misc);
                    counts[2] += 1;
                }
            }
        }
        if counts[0] != word(b, 0x2d4) {
            put(b, 0x2d4, counts[0]);
            put(b, 0x10360, counts[0])
        }
        put(b, 0x1ebec, counts[1]);
        let old = word(b, SPELL - 4);
        if counts[2] < old {
            let end = SPELL + old as usize * 16;
            if end > DEP {
                return Err(InvalidEdit.error("Spell table overlaps storage"));
            }
            b[SPELL + counts[2] as usize * 16..end].fill(0)
        }
        put(b, SPELL - 4, counts[2]);
        Ok(())
    }
}
pub fn secondary<T: AsRef<[u8]> + AsMut<[u8]> + ?Sized>(
    b: &mut T,
    slot: u8,
    primary: &[u8],
) -> Result<()> {
    let base = slot
        .checked_sub(1)
        .ok_or_else(|| InvalidEdit.error("Invalid slot"))? as usize
        * 320;
    if b.as_ref().len() <= base + 0x24c || primary.len() < 0xf5 {
        return Err(InvalidSave.error("Secondary file is too short"));
    }
    let name = base + 0x21d..base + 0x23d;
    if b.as_ref()[name.clone()] != primary[0xd5..0xf5] || b.as_ref()[base + 0x24c] != primary[4] {
        let bytes = b.as_mut();
        bytes[name].copy_from_slice(&primary[0xd5..0xf5]);
        bytes[base + 0x24c] = primary[4];
    }
    Ok(())
}
