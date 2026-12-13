import CurveProof.Named
import SafeVote.Sig.CompositeVerdict
import SafeVote.Sig.LockVerdict
import SafeVote.Sig.MlVerdict
import SafeVote.Sig.SlhVerdict
import SafeVote.Sig.Sha256Spec
import SafeVote.Sig.Sha512Spec

/-! ML-DSA and mathematical ECDSA acceptance inside the two-signature dispatcher and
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

/-- RFC 10073 §6 selects the message prehash separately from the ECDSA digest. -/
def prehash : Instance → Bytes → Bytes
  | .m44p256 => Sha256Spec.digest
  | .m65p256 | .m65p384 | .m87p384 | .m87p521 => Sha512Spec.digest512

def ecDigest : Instance → Bytes → Bytes
  | .m44p256 | .m65p256 => Sha256Spec.digest
  | .m65p384 | .m87p384 => Sha512Spec.digest384
  | .m87p521 => Sha512Spec.digest512

private theorem prehash_eq (i : Instance) (m : Bytes) : i.prehash m = prehash i m := by
  cases i with
  | m44p256 => exact Sha256Spec.sha256_eq m
  | m65p256 | m65p384 | m87p384 | m87p521 => exact Sha512Spec.sha512_eq m

private theorem ecDigest_eq (i : Instance) (m : Bytes) : i.algorithm.Trad.Hash m = ecDigest i m := by
  cases i with
  | m44p256 | m65p256 => exact Sha256Spec.sha256_eq m
  | m65p384 | m87p384 => exact Sha512Spec.sha384_eq m
  | m87p521 => exact Sha512Spec.sha512_eq m

/-- RFC 10073 §2.2 message representative, using the independent message digest. -/
def representative (i : Instance) (message ctx : Bytes) : Bytes :=
  Sig.Composite.Prefix ++ i.label.toUTF8 ++ ⟨#[ctx.size.toUInt8]⟩ ++ ctx ++ prehash i message

private theorem representative_eq (i : Instance) (message ctx : Bytes) :
    Representative.wire i message ctx ctx.size.toUInt8 = representative i message ctx :=
  by
    unfold Representative.wire representative
    rw [prehash_eq]
    rfl

def EcConditions (form : Encoding) (i : Instance) (key repr sig : Bytes) : Prop :=
  let a := i.algorithm.Trad
  CurveProof.Accepts (domain i) form ((a.curve.p.log2 + 8) / 8) ((a.curve.n.log2 + 8) / 8)
    (ecDigest i repr) key sig .empty

private theorem component_iff (form : Encoding) (i : Instance) (key repr sig : Bytes) :
    CompositeVerdict.EcConditions form i.algorithm.Trad key repr sig ↔
      EcConditions form i key repr sig := by
  unfold CompositeVerdict.EcConditions EcConditions
  let a := i.algorithm.Trad
  rw [← ecDigest_eq]
  simpa only [curve_eq] using
    CurveProof.accepts_iff (domain i) form ((a.curve.p.log2 + 8) / 8) ((a.curve.n.log2 + 8) / 8)
      (a.Hash repr) key sig .empty

def mlInstance : Instance → MlDispatch.Instance
  | .m44p256 => .m44
  | .m65p256 | .m65p384 => .m65
  | .m87p384 | .m87p521 => .m87

private theorem ml_conditions (i : Instance) (key repr sig ctx : Bytes) :
    MlDispatch.Conditions i.algorithm.MLDSA key repr sig ctx ↔
      MlSpec.Accepts (mlInstance i) key repr sig ctx := by
  have params : i.algorithm.MLDSA = (mlInstance i).params := by cases i <;> rfl
  rw [params]
  exact MlSpec.conditions_iff (mlInstance i) key repr sig ctx

def Conditions (form : Encoding) (i : Instance) (key message sig ctx : Bytes) : Prop :=
  let repr := representative i message ctx
  ctx.size ≤ 255 ∧ ∃ mk ek ms es : Bytes, key = mk ++ ek ∧ sig = ms ++ es ∧
    MlSpec.Accepts (mlInstance i) mk repr ms i.label.toUTF8 ∧
    EcConditions form i ek repr es

/-- Both supported ECDSA encodings and all five composite instances. -/
theorem verdict (form : Encoding) (i : Instance) (key message sig ctx : Bytes) :
    Verdict (Sig.verify (CompositeVerdict.dispatch form i.algorithm) key message sig ctx)
      (Conditions form i key message sig ctx) := by
  have h : CompositeVerdict.Conditions form i key message sig ctx ↔
      Conditions form i key message sig ctx := by
    simp only [CompositeVerdict.Conditions, Conditions, representative_eq, component_iff, ml_conditions]
  exact ⟨(CompositeVerdict.accepts_iff ..).trans h, (CompositeVerdict.refuses_iff ..).trans h.not⟩

/-- Signed election-lock rows use a fixed-width P-384 signature with a SHA-384
digest. The other two signatures retain their own encodings and contexts. -/
def LockConditions (key repr sig : Bytes) : Prop :=
  ∃ mk ek sk ms es ss : Bytes,
    key = mk ++ (ek ++ sk) ∧ sig = ms ++ (es ++ ss) ∧
    (mk.size = 1952 ∧ ms.size = 3309 ∧
      MlSpec.Accepts .m65 mk repr ms "COMPSIG-MLDSA65-ECDSA-P384-SHA512".toUTF8) ∧
    (ek.size = 97 ∧ es.size = 96 ∧
      CurveProof.Accepts d384 .fixed 48 48 (Sha512Spec.digest384 repr) ek es .empty) ∧
    (sk.size = 48 ∧ ss.size = 16224 ∧
      SlhSpec.Accepts .s192 sk repr ss "mldsa65-p384-slh192s".toUTF8)

def LockAccepted (key message sig : Bytes) : Prop :=
  LockConditions key (representative .m65p384 message "sv2/mldsa65-p384-slh192s/lock".toUTF8) sig

theorem lock_verdict (key message sig : Bytes) :
    Verdict (Format2.ElectionLock.signatureOK key message sig) (LockAccepted key message sig) := by
  have ec (digest pk s ctx : Bytes) :
      Ecdsa.Named.Accepts .fixed Ecdsa.P384 48 48 digest pk s ctx ↔
        CurveProof.Accepts d384 .fixed 48 48 digest pk s ctx :=
    CurveProof.accepts_iff d384 ..
  have ml (pk m s ctx : Bytes) : MlDispatch.Conditions MlDsa.mlDsa65 pk m s ctx ↔
      MlSpec.Accepts .m65 pk m s ctx := MlSpec.conditions_iff .m65 pk m s ctx
  have h : Representative.LockAccepted key message sig ↔ LockAccepted key message sig := by
    have ok : "sv2/mldsa65-p384-slh192s/lock".toUTF8.size < 256 := by decide
    simp only [Representative.LockAccepted, LockAccepted, Representative.checked, ok, ite_true,
      Option.some.injEq, representative_eq, exists_eq_left', Representative.LockConditions,
      LockConditions, ml, ec, SlhSpec.accepted_iff, Sha512Spec.sha384_eq]
  exact ⟨(Representative.lock_accepts_iff ..).trans h, (Representative.lock_refuses_iff ..).trans h.not⟩

end CurveProof.Composite
