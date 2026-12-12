import SafeVote.Sig
import SafeVote.Sig.DerDecode

/-! The DER branches of signature dispatch, conditional on their component verification results. -/
namespace SafeVote.Sig.Ecdsa.Der

private theorem verify_bytes_iff (a : Algorithm) (pk message signature : Bytes) :
    verifyBytes a.curve a.Hash decodeDer pk message signature = true ↔
      ∃ point r s, a.curve.decodePoint pk = some point ∧ Signature r s signature ∧
        a.curve.verify a.Hash point message r s = true := by
  constructor
  · intro accepted
    obtain ⟨point, r, s, key, decoded, verified⟩ := verify_of_verifyBytes accepted
    exact ⟨point, r, s, key, decode_iff.mp decoded, verified⟩
  · rintro ⟨point, r, s, key, grammar, verified⟩
    simpa only [verifyBytes, key, decode_iff.mpr grammar] using verified

/-- Standalone ECDSA takes an empty application context and verifies the
    original message with the pair described by the complete signature bytes. -/
theorem ecdsaDer_iff (a : Algorithm) (pk message signature ctx : Bytes) :
    Sig.verify (.ecdsaDer a) pk message signature ctx = true ↔
      ctx = ByteArray.empty ∧
      ∃ point r s, a.curve.decodePoint pk = some point ∧ Signature r s signature ∧
        a.curve.verify a.Hash point message r s = true := by
  simp only [Sig.verify, Bool.and_eq_true, ByteArray.isEmpty, beq_iff_eq,
    ByteArray.size_eq_zero_iff, verify_bytes_iff]

/-- The ML-DSA prefix and the ECDSA suffix verify the same composite message
    representative. The ML-DSA context is the algorithm label. -/
theorem compositeDer_iff (a : Composite.Algorithm) (pk message signature ctx : Bytes) :
    let keySplit := MlDsa.publicKeyLength a.MLDSA
    let sigSplit := MlDsa.signatureLength a.MLDSA
    let repr := Composite.representative a message ctx
    Sig.verify (.compositeDer a) pk message signature ctx = true ↔
      ctx.size ≤ 255 ∧
      MlDsa.Verify a.MLDSA (pk.extract 0 keySplit) repr (signature.extract 0 sigSplit)
        a.Label.toUTF8 = true ∧
      ∃ point r s, a.Trad.curve.decodePoint (pk.extract keySplit pk.size) = some point ∧
        Signature r s (signature.extract sigSplit signature.size) ∧
        a.Trad.curve.verify a.Trad.Hash point repr r s = true := by
  simp only [Sig.verify, Composite.Verify, Composite.DeserializePublicKey,
    Composite.DeserializeSignatureValue, Bool.and_eq_true, decide_eq_true_eq,
    verify_bytes_iff, and_assoc]

end SafeVote.Sig.Ecdsa.Der
