import SafeVote.Sig.Ecdsa

/-! The SHA-256 digest used by ECDSA agrees byte for byte with the vendored
bit-level transcription of FIPS 180-4 §6.2. The standard defines SHA-256
for messages shorter than 2^64 bits. The equality below also holds for the
total Lean functions beyond this bound. -/
namespace SafeVote.Sig.Sha256Spec

/-- Read the input as bytes in order and pack the reference digest into a byte array. -/
def digest (M : ByteArray) : ByteArray :=
  (Hash.Sha256.Spec.sha256_bytes M.data.toList).toByteArray

/-- The native and Wasm Lean paths use the vendored fast SHA-256 implementation.
Its existing compression and padding proofs apply directly to SafeVote's wrapper. -/
theorem sha256_eq (M : ByteArray) : Ecdsa.sha256 M = digest M := by
  apply Hash.Sha256.Hex.byteArray_eq_of_data
  simpa only [digest, Ecdsa.sha256, Hash.Sha256.Digest.toList, List.toList_data_toByteArray] using Hash.Sha256.sha256_spec M

end SafeVote.Sig.Sha256Spec
