//! Shared USER.DAT offsets and read primitives. Check bounds before using offsets.
use crate::{ErrorCode::InvalidSave, Result};

pub(super) const INV: usize = 0x2dc;
pub(super) const INVENTORY_LIMIT: usize = 2048;
pub(super) const NAME_UNITS: usize = 16;
pub(super) const DEP: usize = 0x14be8;
pub(super) const SPELL: usize = 0x143ec;
pub(super) const DUR: usize = 0x10364;
pub(super) const NONE: u32 = u32::MAX;
pub(super) const CATEGORIES: [(&str, u32); 4] = [
    ("weapons", 0),
    ("armor", 0x10000000),
    ("rings", 0x20000000),
    ("goods", 0x40000000),
];
pub(super) fn word(b: &[u8], p: usize) -> u32 {
    u32::from_be_bytes(b[p..p + 4].try_into().unwrap())
}
pub(super) fn half(b: &[u8], p: usize) -> u32 {
    u16::from_be_bytes([b[p], b[p + 1]]) as u32
}
pub(super) fn name(b: &[u8]) -> String {
    String::from_utf16_lossy(
        &b[0xd5..0xf5]
            .as_chunks::<2>()
            .0
            .iter()
            .copied()
            .map(u16::from_le_bytes)
            .take_while(|&x| x != 0)
            .collect::<Vec<_>>(),
    )
}
#[derive(Clone, Copy)]
pub(super) enum Format {
    Byte,
    Word,
    Float,
    Bit(u8),
}
pub(super) use Format::*;
pub(super) const FIELDS: &[(&str, usize, Format)] = &[
    ("world", 0x4, Byte),
    ("block", 0x5, Byte),
    ("currHP", 0x50, Word),
    ("currMaxHP", 0x54, Word),
    ("maxHP", 0x58, Word),
    ("currMP", 0x5c, Word),
    ("currMaxMP", 0x60, Word),
    ("maxMP", 0x64, Word),
    ("currStam", 0x6c, Word),
    ("currMaxStam", 0x70, Word),
    ("maxStam", 0x74, Word),
    ("vit", 0x80, Word),
    ("int", 0x88, Word),
    ("end", 0x90, Word),
    ("str", 0x98, Word),
    ("dex", 0xa0, Word),
    ("magic", 0xa8, Word),
    ("faith", 0xb0, Word),
    ("luck", 0xb8, Word),
    ("souls", 0xbc, Word),
    ("soulMem", 0xc8, Word),
    ("levelsPurchased", 0xcc, Word),
    ("phantomType", 0xd3, Byte),
    ("gender", 0xf6, Byte),
    ("startClass", 0xfb, Byte),
    ("hairstyle", 0x2b4, Word),
    ("spellSlots", 0x102e0, Word),
    ("miracleSlots", 0x1030c, Word),
    ("hairR", 0x14368, Float),
    ("hairG", 0x1436c, Float),
    ("hairB", 0x14370, Float),
    ("charTendency", 0x1ebf0, Float),
    ("nexusTendency", 0x1ebf8, Float),
    ("w1Tendency", 0x1ec00, Float),
    ("w2Tendency", 0x1ec20, Float),
    ("w3Tendency", 0x1ec10, Float),
    ("w4Tendency", 0x1ec08, Float),
    ("w5Tendency", 0x1ec18, Float),
    ("clearCount", 0x1ec58, Byte),
    ("sageFreke.friendly", 0x1fd55, Bit(4)),
    ("sageFreke.hostile", 0x1fd55, Bit(8)),
    ("sageFreke.dead", 0x1fd55, Bit(16)),
    ("boldwin.friendly", 0x1fd81, Bit(1)),
    ("boldwin.hostile", 0x1fd81, Bit(2)),
    ("boldwin.dead", 0x1fd81, Bit(4)),
    ("thomas.friendly", 0x1fd75, Bit(64)),
    ("thomas.hostile", 0x1fd75, Bit(128)),
    ("thomas.dead", 0x1fd76, Bit(1)),
    ("archSealed", 0x1f965, Bit(64)),
];
pub(super) const EQUIP: &[(&str, usize, usize)] = &[
    ("leftHand1", 0x28c, 0x238),
    ("rightHand1", 0x290, 0x23c),
    ("leftHand2", 0x294, 0x240),
    ("rightHand2", 0x298, 0x244),
    ("arrows", 0x29c, 0x248),
    ("bolts", 0x2a0, 0x24c),
    ("helmet", 0x2a4, 0x250),
    ("chest", 0x2a8, 0x254),
    ("gauntlets", 0x2ac, 0x258),
    ("leggings", 0x2b0, 0x25c),
    ("ring1", 0x2b8, 0x264),
    ("ring2", 0x2bc, 0x268),
    ("quickSlot1", 0x2c0, 0x26c),
    ("quickSlot2", 0x2c4, 0x270),
    ("quickSlot3", 0x2c8, 0x274),
    ("quickSlot4", 0x2cc, 0x278),
    ("quickSlot5", 0x2d0, 0x27c),
];
pub(super) fn fields(b: &[u8]) -> Result<Vec<(&'static str, usize, Format)>> {
    if b.len() < 0x22000 || word(b, 0x170) == 0 {
        return Err(InvalidSave.error("Truncated or deleted character"));
    }
    let p = 0x21ae3 + half(b, 0x21ae1) as usize;
    if p + 24 > b.len() {
        return Err(InvalidSave.error("Invalid position table"));
    }
    let mut f = FIELDS.to_vec();
    f.extend([
        ("x", p, Float),
        ("y", p + 4, Float),
        ("z", p + 8, Float),
        ("rot", p + 20, Float),
    ]);
    Ok(f)
}
