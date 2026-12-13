#![no_main]
libfuzzer_sys::fuzz_target!(|data: &[u8]| demonsave_fuzz::exercise("pfdserialize", data));
