// Run the same invariants as libFuzzer without a nightly compiler or disk corpus.
#[path = "../../../fuzz/src/lib.rs"]
mod oracles;
use oracles::exercise;
#[test]
fn folder_shapes() {
    for selector in [0, 1, 2, 0x81, 0x82, 3, 4, 5, 0x85, 6, 0x80, 7, 0x40, 0xc1] {
        exercise("saveapi", &[selector])
    }
}
#[test]
fn deterministic_corpus() {
    let f = test_support::fixture(false).0;
    let encrypted = test_support::fixture(true).0;
    for target in [
        "readsave",
        "pfd",
        "sfo",
        "roundtrip",
        "pipeline",
        "encexport",
        "crypto",
        "pfdcreate",
        "pfdserialize",
        "savefolder",
        "sfofields",
    ] {
        let seed = if target.starts_with("pfd") {
            &encrypted["PARAM.PFD"]
        } else if target.starts_with("sfo") {
            &f["PARAM.SFO"]
        } else {
            &f["USER.DAT"]
        };
        for bytes in [&seed[..], &[], &[0xff; 17], &[0; 32], &[0x42; 119]] {
            exercise(target, bytes)
        }
    }
}
