import CurveProof.Domains
import CurveProof.Equation
import SafeVote.Sig.NamedEcdsa
import SafeVote.Sig.Sha256Spec
import SafeVote.Sig.Sha512Spec

/-! Byte-level acceptance and refusal for the named ECDSA verifiers, with
the verification equation stated in the elliptic curve's additive group. -/

namespace CurveProof
open SafeVote.Sig.Ecdsa
open SafeVote.Sig.Ecdsa.Named (Encoding Verdict)

/-- The uncompressed key, signature encoding and group equation for an already hashed message. -/
def Accepts (d : Domain) (form : Encoding) (kw sw : Nat) (digest pk signature ctx : Bytes) : Prop :=
  ctx = ByteArray.empty ∧ ∃ x y coordinates r s,
    PaddedPair kw x y coordinates ∧ pk = ByteArray.empty.push 0x04 ++ coordinates ∧
    form.pair sw r s signature ∧ GroupEquation d digest x y r s

theorem accepts_iff (d : Domain) (form : Encoding) (kw sw : Nat) (digest pk signature ctx : Bytes) :
    Named.Accepts form d.c kw sw digest pk signature ctx ↔ Accepts d form kw sw digest pk signature ctx := by
  simp only [Named.Accepts, Accepts, equation_iff]

private theorem group_verdict {actual : Bool} {p q : Prop} (hp : Verdict actual p) (h : p ↔ q) :
    Verdict actual q :=
  ⟨hp.1.trans h, hp.2.trans h.not⟩

theorem p256_sha256 (form : Encoding) (pk message signature ctx : Bytes) :
    Verdict (SafeVote.Sig.verify (form.dispatch P256_SHA256) pk message signature ctx)
      (Accepts d256 form 32 32 (SafeVote.Sig.Sha256Spec.digest message) pk signature ctx) := by
  rw [← SafeVote.Sig.Sha256Spec.sha256_eq]
  exact group_verdict (Named.p256_sha256 form pk message signature ctx) (accepts_iff d256 ..)

theorem p384_sha384 (form : Encoding) (pk message signature ctx : Bytes) :
    Verdict (SafeVote.Sig.verify (form.dispatch P384_SHA384) pk message signature ctx)
      (Accepts d384 form 48 48 (SafeVote.Sig.Sha512Spec.digest384 message) pk signature ctx) := by
  rw [← SafeVote.Sig.Sha512Spec.sha384_eq]
  exact group_verdict (Named.p384_sha384 form pk message signature ctx) (accepts_iff d384 ..)

theorem p521_sha512 (form : Encoding) (pk message signature ctx : Bytes) :
    Verdict (SafeVote.Sig.verify (form.dispatch P521_SHA512) pk message signature ctx)
      (Accepts d521 form 66 66 (SafeVote.Sig.Sha512Spec.digest512 message) pk signature ctx) := by
  rw [← SafeVote.Sig.Sha512Spec.sha512_eq]
  exact group_verdict (Named.p521_sha512 form pk message signature ctx) (accepts_iff d521 ..)

end CurveProof
