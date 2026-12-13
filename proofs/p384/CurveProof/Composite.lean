import CurveProof.Named
import SafeVote.Sig.CompositeVerdict
import SafeVote.Sig.LockVerdict

/-! Mathematical ECDSA acceptance inside the two-signature dispatcher and
the three-signature election lock. Each component receives the representative
and context selected by its verifier. -/

namespace CurveProof.Composite

open SafeVote
open SafeVote.Sig
open Representative (Instance)
open Ecdsa.Named (Encoding Verdict)

def domain : Instance → Domain
  | .m44p256 | .m65p256 => d256
  | .m65p384 | .m87p384 => d384
  | .m87p521 => d521

private theorem curve_eq (i : Instance) : (domain i).c = i.algorithm.Trad.curve := by
  cases i <;> rfl

def EcConditions (form : Encoding) (i : Instance) (key repr sig : Bytes) : Prop :=
  let a := i.algorithm.Trad
  CurveProof.Accepts (domain i) form ((a.curve.p.log2 + 8) / 8) ((a.curve.n.log2 + 8) / 8)
    (a.Hash repr) key sig .empty

private theorem component_iff (form : Encoding) (i : Instance) (key repr sig : Bytes) :
    CompositeVerdict.EcConditions form i.algorithm.Trad key repr sig ↔
      EcConditions form i key repr sig := by
  unfold CompositeVerdict.EcConditions EcConditions
  let a := i.algorithm.Trad
  simpa only [curve_eq] using
    CurveProof.accepts_iff (domain i) form ((a.curve.p.log2 + 8) / 8) ((a.curve.n.log2 + 8) / 8)
      (a.Hash repr) key sig .empty

def Conditions (form : Encoding) (i : Instance) (key message sig ctx : Bytes) : Prop :=
  let repr := Representative.wire i message ctx ctx.size.toUInt8
  ctx.size ≤ 255 ∧ ∃ mk ek ms es : Bytes, key = mk ++ ek ∧ sig = ms ++ es ∧
    MlDispatch.Conditions i.algorithm.MLDSA mk repr ms i.label.toUTF8 ∧
    EcConditions form i ek repr es

/-- Both supported ECDSA encodings and all five composite instances. -/
theorem verdict (form : Encoding) (i : Instance) (key message sig ctx : Bytes) :
    Verdict (Sig.verify (CompositeVerdict.dispatch form i.algorithm) key message sig ctx)
      (Conditions form i key message sig ctx) := by
  have h : CompositeVerdict.Conditions form i key message sig ctx ↔
      Conditions form i key message sig ctx := by
    simp only [CompositeVerdict.Conditions, Conditions, component_iff]
  exact ⟨(CompositeVerdict.accepts_iff ..).trans h, (CompositeVerdict.refuses_iff ..).trans h.not⟩

/-- Signed election-lock rows use a fixed-width P-384 signature with a SHA-384
digest. The other two signatures retain their own encodings and contexts. -/
def LockConditions (key repr sig : Bytes) : Prop :=
  ∃ mk ek sk ms es ss : Bytes,
    key = mk ++ (ek ++ sk) ∧ sig = ms ++ (es ++ ss) ∧
    (mk.size = 1952 ∧ ms.size = 3309 ∧
      MlDispatch.Conditions MlDsa.mlDsa65 mk repr ms "COMPSIG-MLDSA65-ECDSA-P384-SHA512".toUTF8) ∧
    (ek.size = 97 ∧ es.size = 96 ∧
      CurveProof.Accepts d384 .fixed 48 48 (Sha512.sha384 repr) ek es .empty) ∧
    (sk.size = 48 ∧ ss.size = 16224 ∧
      SlhDsa.Accepted .s192 sk repr ss "mldsa65-p384-slh192s".toUTF8)

def LockAccepted (key message sig : Bytes) : Prop :=
  ∃ repr, Representative.checked .m65p384 message "sv2/mldsa65-p384-slh192s/lock".toUTF8 = some repr ∧
    LockConditions key repr sig

theorem lock_verdict (key message sig : Bytes) :
    Verdict (Format2.ElectionLock.signatureOK key message sig) (LockAccepted key message sig) := by
  have ec (digest pk s ctx : Bytes) :
      Ecdsa.Named.Accepts .fixed Ecdsa.P384 48 48 digest pk s ctx ↔
        CurveProof.Accepts d384 .fixed 48 48 digest pk s ctx :=
    CurveProof.accepts_iff d384 ..
  have h : Representative.LockAccepted key message sig ↔ LockAccepted key message sig := by
    simp only [Representative.LockAccepted, LockAccepted, Representative.LockConditions, LockConditions, ec]
  exact ⟨(Representative.lock_accepts_iff ..).trans h, (Representative.lock_refuses_iff ..).trans h.not⟩

end CurveProof.Composite
