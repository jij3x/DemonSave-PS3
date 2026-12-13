//! PS3 save-specific transforms. The counter precedes a second AES pass.
use aes::{
    cipher::{BlockDecrypt, BlockEncrypt, KeyInit},
    Aes128, Block,
};
use hmac::{Hmac, Mac};
use sha1::Sha1;

pub fn hash(key: &[u8], data: &[u8]) -> [u8; 20] {
    let mut h = <Hmac<Sha1> as Mac>::new_from_slice(key).expect("HMAC accepts arbitrary keys");
    h.update(data);
    h.finalize().into_bytes().into()
}
fn xor(dst: &mut [u8], src: &[u8]) {
    for (b, k) in dst.iter_mut().zip(src) {
        *b ^= k
    }
}
pub fn cbc(iv: &[u8], bytes: &mut [u8], encrypt: bool) {
    let sys = hex::decode("D413B89663E1FE9F75143D3BB4565274").unwrap();
    let aes = Aes128::new_from_slice(&sys).unwrap();
    let mut prev = Block::clone_from_slice(&iv[..16]);
    for chunk in bytes.as_chunks_mut::<16>().0 {
        let block = Block::from_mut_slice(chunk);
        if encrypt {
            xor(block, &prev);
            aes.encrypt_block(block);
            prev = *block;
        } else {
            let current = *block;
            aes.decrypt_block(block);
            xor(block, &prev);
            prev = current;
        }
    }
}
pub fn transform(key: &[u8; 16], bytes: &mut Vec<u8>, encrypt: bool) {
    bytes.resize(bytes.len().next_multiple_of(16), 0);
    let aes = Aes128::new(key.into());
    for (i, b) in bytes.as_chunks_mut::<16>().0.iter_mut().enumerate() {
        let mut counter = Block::default();
        counter[..8].copy_from_slice(&(i as u64).to_be_bytes());
        aes.encrypt_block(&mut counter);
        let block = Block::from_mut_slice(b);
        if !encrypt {
            aes.decrypt_block(block)
        }
        xor(block, &counter);
        if encrypt {
            aes.encrypt_block(block)
        }
    }
}
