import SafeVote.Sig.DerDispatch
import SafeVote.Sig.FixedDispatch
import SafeVote.Sig.VerifyEquation

/-! Standalone ECDSA verdicts for the two signature encodings. Both use the same
uncompressed SEC 1 public key. The digest functions and the projective group
operation in `Equation` refer to the implementations in SafeVote. -/

namespace SafeVote.Sig.Ecdsa.Named

inductive Encoding where
  | fixed
  | der

def Encoding.dispatch : Encoding → Algorithm → SigType
  | .fixed => SigType.ecdsa
  | .der => SigType.ecdsaDer

/-- An exact byte description of the signature's two scalars. -/
def Encoding.pair (form : Encoding) (width r s : Nat) (signature : Bytes) : Prop :=
  match form with
  | .fixed => PaddedPair width r s signature
  | .der => Der.Signature r s signature

/-- The key tag, coordinate and signature encodings, context and verification
equation for the digest of the original message. -/
def Accepts (form : Encoding) (curve : Curve) (keyWidth scalarWidth : Nat)
    (digest pk signature ctx : Bytes) : Prop :=
  ctx = ByteArray.empty ∧ ∃ x y coordinates r s,
    PaddedPair keyWidth x y coordinates ∧ pk = ByteArray.empty.push 0x04 ++ coordinates ∧
    form.pair scalarWidth r s signature ∧ Equation curve digest x y r s

theorem accepts_iff (form : Encoding) (a : Algorithm) (pk message signature ctx : Bytes) :
    Sig.verify (form.dispatch a) pk message signature ctx = true ↔
      Accepts form a.curve ((a.curve.p.log2 + 8) / 8) ((a.curve.n.log2 + 8) / 8)
        (a.Hash message) pk signature ctx := by
  cases form with
  | fixed =>
    simpa only [Encoding.dispatch, Accepts, Encoding.pair, verify_equation_iff] using
      ecdsaFixed_iff a pk message signature ctx
  | der =>
    rw [Encoding.dispatch, Der.ecdsaDer_iff, Accepts]
    apply and_congr_right
    intro _
    constructor
    · rintro ⟨q, r, s, decoded, pair, checked⟩
      obtain ⟨x, y, coords, rfl, fields, tag⟩ := decodePoint_iff.mp decoded
      exact ⟨x, y, coords, r, s, fields, tag, pair, (verify_equation_iff ..).mp checked⟩
    · rintro ⟨x, y, coords, r, s, fields, tag, pair, equation⟩
      exact ⟨.affine x y, r, s, decodePoint_iff.mpr ⟨x, y, coords, rfl, fields, tag⟩,
        pair, (verify_equation_iff ..).mpr equation⟩

/-- Complete Boolean specification, including all byte-level refusals. -/
def Verdict (actual : Bool) (accepts : Prop) : Prop :=
  (actual = true ↔ accepts) ∧ (actual = false ↔ ¬ accepts)

theorem dispatch_verdict (form : Encoding) (a : Algorithm) (pk message signature ctx : Bytes) :
    Verdict (Sig.verify (form.dispatch a) pk message signature ctx)
      (Accepts form a.curve ((a.curve.p.log2 + 8) / 8) ((a.curve.n.log2 + 8) / 8)
        (a.Hash message) pk signature ctx) := by
  have yes := accepts_iff form a pk message signature ctx
  exact ⟨yes, by rw [← yes]; cases Sig.verify (form.dispatch a) pk message signature ctx <;> decide⟩

theorem p256_sha256 (form : Encoding) (pk message signature ctx : Bytes) :
    Verdict (Sig.verify (form.dispatch P256_SHA256) pk message signature ctx)
      (Accepts form P256 32 32 (sha256 message) pk signature ctx) :=
  dispatch_verdict form P256_SHA256 pk message signature ctx

theorem p384_sha384 (form : Encoding) (pk message signature ctx : Bytes) :
    Verdict (Sig.verify (form.dispatch P384_SHA384) pk message signature ctx)
      (Accepts form P384 48 48 (Sha512.sha384 message) pk signature ctx) :=
  dispatch_verdict form P384_SHA384 pk message signature ctx

set_option maxRecDepth 2048 in
theorem p521_sha512 (form : Encoding) (pk message signature ctx : Bytes) :
    Verdict (Sig.verify (form.dispatch P521_SHA512) pk message signature ctx)
      (Accepts form P521 66 66 (Sha512.sha512 message) pk signature ctx) :=
  dispatch_verdict form P521_SHA512 pk message signature ctx

end SafeVote.Sig.Ecdsa.Named
