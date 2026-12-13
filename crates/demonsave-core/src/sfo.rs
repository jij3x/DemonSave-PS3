use crate::{
    ErrorCode::{InvalidEdit, InvalidSave},
    Result,
};
use std::collections::BTreeMap;
use std::ops::Range;

pub fn index(b: &[u8]) -> Result<BTreeMap<String, Range<usize>>> {
    if b.len() < 20 || &b[..4] != b"\0PSF" {
        return Err(InvalidSave.error("Invalid PARAM.SFO header"));
    }
    let word = |i| u32::from_le_bytes(b[i..i + 4].try_into().unwrap()) as usize;
    let (keys, data, count) = (word(8), word(12), word(16));
    if keys > b.len() || data > b.len() || count > (b.len() - 20) / 16 {
        return Err(InvalidSave.error("Invalid SFO table"));
    }
    let mut fields = BTreeMap::new();
    for i in 0..count {
        let off = 20 + i * 16;
        let start = keys + u16::from_le_bytes([b[off], b[off + 1]]) as usize;
        let raw = b
            .get(start..data)
            .ok_or_else(|| InvalidSave.error("Invalid SFO key"))?;
        let end = raw
            .iter()
            .position(|&x| x == 0)
            .ok_or_else(|| InvalidSave.error("Unterminated SFO key"))?;
        let name =
            std::str::from_utf8(&raw[..end]).map_err(|_| InvalidSave.error("Invalid SFO name"))?;
        let Some(pos) = data.checked_add(word(off + 12)) else {
            return Err(InvalidSave.error("SFO offset overflow"));
        };
        let len = word(off + 4);
        if pos > b.len()
            || len > b.len() - pos
            || len > word(off + 8)
            || word(off + 8) > b.len() - pos
            || fields.insert(name.to_owned(), pos..pos + len).is_some()
        {
            return Err(InvalidSave.error("Invalid SFO field"));
        }
    }
    Ok(fields)
}
pub fn account(b: &[u8]) -> Result<Option<String>> {
    let fields = index(b)?;
    fields
        .get("ACCOUNT_ID")
        .map(|r| {
            b[r.clone()]
                .get(..16)
                .map(hex::encode)
                .ok_or_else(|| InvalidSave.error("Invalid ACCOUNT_ID size"))
        })
        .transpose()
}
pub fn patch<T: AsRef<[u8]> + AsMut<[u8]> + ?Sized>(
    b: &mut T,
    profile: u8,
    account: &Option<String>,
    encrypted: bool,
) -> Result<()> {
    let fields = index(b.as_ref())?;
    // Request writable bytes only when a field actually changes.
    let mut write = |range: Range<usize>, value: &[u8], error: &str| -> Result<()> {
        let target = b
            .as_ref()
            .get(range.clone())
            .and_then(|s| s.get(..value.len()))
            .ok_or_else(|| InvalidSave.error(error))?;
        if target != value {
            b.as_mut()[range][..value.len()].copy_from_slice(value);
        }
        Ok(())
    };
    if let Some(s) = account {
        let range = fields
            .get("ACCOUNT_ID")
            .ok_or_else(|| InvalidSave.error("Missing ACCOUNT_ID"))?;
        let mut id = [0; 16];
        if !s.is_empty() {
            hex::decode_to_slice(s, &mut id)
                .map_err(|_| InvalidEdit.error("Account ID must contain 32 hex digits"))?
        }
        write(range.clone(), &id, "Invalid ACCOUNT_ID size")?;
    }
    if let Some(range) = fields.get("ATTRIBUTE").filter(|_| encrypted) {
        write(range.clone(), &[0; 4], "Invalid ATTRIBUTE size")?;
    }
    write(0x570..0x571, &[profile], "Missing profile")
}
