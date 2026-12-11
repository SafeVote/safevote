// Run as an example of the draft-05 authors' pinned hpke-ref crate. The
// deterministic encapsulation coins and recipient are PUBLIC Appendix A.6 inputs.
use hpke_ref::{test_vectors::TestVector, *};

fn main() {
    let vector: TestVector = serde_json::from_reader(std::io::stdin()).unwrap();
    assert_eq!(
        (vector.mode, vector.kem_id, vector.kdf_id, vector.aead_id),
        (0, 81, 2, 2)
    );
    vector.verify().unwrap();
    let (_, pk) = MlKem1024P384::derive_key_pair(&vector.ikm_r);
    let (secret, enc) = MlKem1024P384::encap_derand(&pk, &vector.ikm_e);
    assert_eq!(enc, vector.enc);
    assert_eq!(secret, vector.shared_secret);
    // P_1(2) = 3 + 2 and the existing tests/OpenedShare.lean context.
    let info = hex::decode("7376322f736861726500835820c9dc57341363f10a35d68fe9887c1e95ad20aad31d1dea76bacc33f91a7b8d4e0102").unwrap();
    let mut scalar = [0u8; 32];
    scalar[31] = 5;
    let suite = Instance::<MlKem1024P384, HkdfSha384, Aes256Gcm>::suite_id();
    let (key, nonce, exporter) = HkdfSha384::combine_secrets(
        &suite,
        Mode::Base,
        &secret,
        &info,
        &[],
        &[],
        Aes256Gcm::N_K,
        Aes256Gcm::N_N,
    );
    let mut sender = Context::<Aes256Gcm, Sender>::new(key, nonce, exporter);
    println!("{}", hex::encode(sender.seal(&[], &scalar)));
}
