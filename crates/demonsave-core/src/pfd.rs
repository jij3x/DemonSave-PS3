//! Big-endian PARAM.PFD v3/v4 directory, bucket chains and authenticated files.
use crate::{crypto::*, ErrorCode::InvalidSave, FileBytes, Files, Result, SharedFiles};
use std::collections::BTreeMap;
const ENTRY: usize = 272;
const HEADER: usize = 120;
fn read(b: &[u8], i: usize) -> u64 {
    u64::from_be_bytes(b[i..i + 8].try_into().unwrap())
}
fn put(b: &mut [u8], i: usize, n: u64) {
    b[i..i + 8].copy_from_slice(&n.to_be_bytes())
}
fn key(name: &str) -> Vec<u8> {
    hex::decode(if name.eq_ignore_ascii_case("PARAM.SFO") {
        "0C08000E090504040D010F000406020209060D03"
    } else {
        "010B0F23450E67890AABCDEFFEDCBA9876543210"
    })
    .unwrap()
}
fn real(b: &[u8]) -> Vec<u8> {
    if read(b, 8) == 3 {
        b[72..92].to_vec()
    } else {
        hash(
            &hex::decode("6B1ACEA246B745FD8F93763B920594CD53483B82").unwrap(),
            &b[72..92],
        )
        .to_vec()
    }
}
fn bucket(name: &str, n: usize) -> usize {
    (name
        .bytes()
        .fold(0u64, |h, c| h.wrapping_mul(31).wrapping_add(c as u64))
        % n as u64) as usize
}
fn signature(b: &mut [u8], encrypt: bool) {
    let (head, tail) = b.split_at_mut(32);
    cbc(&head[16..], &mut tail[..64], encrypt)
}
fn filename(entry: &[u8]) -> Result<&str> {
    let raw = entry[8..73].split(|&v| v == 0).next().unwrap();
    if raw.is_empty() || !raw.is_ascii() {
        return Err(InvalidSave.error("Invalid PFD filename"));
    }
    Ok(std::str::from_utf8(raw).unwrap())
}
// Only called after checking all table extents. A visited set also bounds malformed chains.
fn sign(b: &mut [u8], cap: usize, used: usize, total: usize) -> Result<()> {
    let k = real(b);
    let base = HEADER + cap * 8;
    let sig = base + ENTRY * total;
    let mut seen = vec![false; used];
    for j in 0..cap {
        let mut at = read(b, HEADER + j * 8);
        let mut chain = Vec::new();
        while at < used as u64 {
            let i = at as usize;
            let offset = base + i * ENTRY;
            let e = &b[offset..offset + ENTRY];
            if seen[i] || bucket(filename(e)?, cap) != j {
                return Err(InvalidSave.error("Corrupt PFD hash chain"));
            }
            seen[i] = true;
            chain.extend_from_slice(&e[8..73]);
            chain.extend_from_slice(&e[80..]);
            at = read(e, 0);
        }
        b[sig + j * 20..sig + (j + 1) * 20].copy_from_slice(&hash(&k, &chain));
    }
    if seen.contains(&false) {
        return Err(InvalidSave.error("Missing PFD entry"));
    }
    let bottom = hash(&k, &b[sig..sig + cap * 20]);
    let top = hash(&k, &b[96..base]);
    b[32..52].copy_from_slice(&bottom);
    b[52..72].copy_from_slice(&top);
    Ok(())
}
pub struct Directory {
    entries: BTreeMap<String, Vec<u8>>,
    pub intact: bool,
}
impl Directory {
    pub fn parse(data: &[u8]) -> Result<Self> {
        if data.len() < HEADER || read(data, 0) != 0x50464442 || !matches!(read(data, 8), 3 | 4) {
            return Err(InvalidSave.error("Invalid PARAM.PFD header"));
        }
        let (n, t, u) = (read(data, 96), read(data, 104), read(data, 112));
        if n > 100000
            || u > n
            || t < u
            || t > data.len() as u64 / ENTRY as u64
            || 120 + n * 28 + t * 272 > data.len() as u64
        {
            return Err(InvalidSave.error("Invalid PFD table sizes"));
        }
        let (cap, total, used) = (n as usize, t as usize, u as usize);
        let base = HEADER + cap * 8;
        let mut b = data.to_vec();
        signature(&mut b, false);
        let mut entries = BTreeMap::new();
        for e in b[base..base + used * ENTRY].as_chunks::<ENTRY>().0 {
            if entries
                .insert(filename(e)?.to_ascii_uppercase(), e.to_vec())
                .is_some()
            {
                return Err(InvalidSave.error("Duplicate PFD entry"));
            }
        }
        let expected = b[32..72].to_vec();
        sign(&mut b, cap, used, total)?;
        let sig = base + total * ENTRY;
        let intact = expected == b[32..72] && data[sig..] == b[sig..];
        Ok(Self { entries, intact })
    }
    pub fn names(&self) -> impl Iterator<Item = &String> {
        self.entries.keys()
    }
    pub fn decrypt(&self, name: &str, data: &mut Vec<u8>) -> Result<()> {
        self.decrypt_with(name, data, |b| b)
    }
    pub(crate) fn decrypt_shared(&self, name: &str, data: &mut FileBytes) -> Result<()> {
        self.decrypt_with(name, data, FileBytes::make_mut)
    }
    fn decrypt_with<T: std::ops::Deref<Target = [u8]>>(
        &self,
        name: &str,
        data: &mut T,
        writable: fn(&mut T) -> &mut Vec<u8>,
    ) -> Result<()> {
        let e = self
            .entries
            .get(&name.to_ascii_uppercase())
            .ok_or_else(|| InvalidSave.error("Missing PFD entry"))?;
        let k = key(name);
        let size = read(e, 264);
        if size > data.len() as u64 || hash(&k, data) != e[144..164] {
            return Err(InvalidSave.error(format!("Invalid hash or length for {name}")));
        }
        if !name.eq_ignore_ascii_case("PARAM.SFO") {
            let mut plain = e[80..144].to_vec();
            cbc(&k, &mut plain, false);
            let data = writable(data);
            transform(plain[..16].try_into().unwrap(), data, false);
            data.truncate(size as usize);
        }
        Ok(())
    }
}
pub type Random<'a> = dyn FnMut(&mut [u8]) -> Result<()> + 'a;
pub fn encrypt(files: &mut Files, rng: &mut Random<'_>) -> Result<Vec<u8>> {
    // The generic PFD codec accepts other USER.DAT prefixes beyond this game.
    // Editor sessions use the narrower set of known slot and rotation names.
    encrypt_matching(
        files,
        rng,
        |b| b,
        |n| n.eq_ignore_ascii_case("PARAM.SFO") || n.to_ascii_uppercase().ends_with("USER.DAT"),
    )
}
pub(crate) fn encrypt_save(files: &mut SharedFiles, rng: &mut Random<'_>) -> Result<Vec<u8>> {
    encrypt_matching(files, rng, FileBytes::make_mut, crate::protected)
}
fn encrypt_matching<T: std::ops::Deref<Target = [u8]>>(
    files: &mut Files<T>,
    rng: &mut Random<'_>,
    writable: fn(&mut T) -> &mut Vec<u8>,
    include: impl Fn(&str) -> bool,
) -> Result<Vec<u8>> {
    let mut entries: Vec<_> = files.iter_mut().filter(|(n, _)| include(n)).collect();
    entries.sort_by_key(|(n, _)| !n.eq_ignore_ascii_case("PARAM.SFO"));
    let count = entries.len();
    let cap = 114.max(count * 8);
    if HEADER + cap * 28 + count * ENTRY > 32768 {
        return Err(InvalidSave.error("Too many protected files"));
    }
    let mut b = vec![0; 32768];
    put(&mut b, 0, 0x50464442);
    put(&mut b, 8, 4);
    rng(&mut b[16..32])?;
    rng(&mut b[72..92])?;
    put(&mut b, 96, cap as u64);
    put(&mut b, 104, count as u64);
    put(&mut b, 112, count as u64);
    let base = HEADER + 8 * cap;
    b[HEADER..base].fill(255);
    let mut links: Vec<_> = (0..cap).map(|j| HEADER + 8 * j).collect();
    for (i, (name, file)) in entries.into_iter().enumerate() {
        let name = name.to_ascii_uppercase();
        if name.len() > 65 || !name.is_ascii() {
            return Err(InvalidSave.error("Invalid PFD filename"));
        }
        let j = bucket(&name, cap);
        let offset = base + i * ENTRY;
        put(&mut b, links[j], i as u64);
        links[j] = offset;
        let e = &mut b[offset..offset + ENTRY];
        put(e, 0, u64::MAX);
        e[8..8 + name.len()].copy_from_slice(name.as_bytes());
        put(e, 264, file.len() as u64);
        rng(&mut e[80..96])?;
        if name != "PARAM.SFO" {
            transform(e[80..96].try_into().unwrap(), writable(file), true)
        }
        let k = key(&name);
        cbc(&k, &mut e[80..144], true);
        e[144..164].copy_from_slice(&hash(&k, file));
    }
    sign(&mut b, cap, count, count)?;
    signature(&mut b, true);
    Ok(b)
}
