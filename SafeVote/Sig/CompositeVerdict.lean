import SafeVote.Sig.MlDispatch
import SafeVote.Sig.NamedEcdsa
import SafeVote.Sig.Representative

/-! Acceptance and refusal of the two-component composite dispatcher for the five
RFC 10073 instances. Both components use the same representative. The ML-DSA
conditions and ECDSA equation retain their specified arithmetic and hash dependencies. -/
namespace SafeVote.Sig.CompositeVerdict

open Representative (Instance)
open Ecdsa.Named (Encoding)

def dispatch : Encoding → Composite.Algorithm → SigType
  | .fixed => SigType.composite
  | .der => SigType.compositeDer

private def mlInstance : Instance → MlDispatch.Instance
  | .m44p256 => .m44
  | .m65p256 | .m65p384 => .m65
  | .m87p384 | .m87p521 => .m87

private theorem ml_iff (i : Instance) (key repr sig : Bytes) :
    MlDsa.Verify i.algorithm.MLDSA key repr sig i.algorithm.Label.toUTF8 = true ↔
      MlDispatch.Conditions i.algorithm.MLDSA key repr sig i.label.toUTF8 := by
  rw [show i.algorithm.MLDSA = (mlInstance i).params by cases i <;> rfl,
    show i.algorithm.Label = i.label by cases i <;> rfl]
  exact MlDispatch.verify_iff (mlInstance i) key repr sig i.label.toUTF8

/-- The ECDSA digest is taken over the representative, including the composite
prehash of the original message. The component itself takes an empty context. -/
def EcConditions (form : Encoding) (a : Ecdsa.Algorithm) (key repr sig : Bytes) : Prop :=
  Ecdsa.Named.Accepts form a.curve ((a.curve.p.log2 + 8) / 8) ((a.curve.n.log2 + 8) / 8)
    (a.Hash repr) key sig ByteArray.empty

private theorem fixed_iff (a : Ecdsa.Algorithm) (key repr sig : Bytes) :
    Ecdsa.verifyBytes a.curve a.Hash a.curve.decodeFixed key repr sig = true ↔
      EcConditions .fixed a key repr sig := Ecdsa.Named.accepts_iff .fixed a key repr sig .empty

private theorem der_iff (a : Ecdsa.Algorithm) (key repr sig : Bytes) :
    Ecdsa.verifyBytes a.curve a.Hash Ecdsa.decodeDer key repr sig = true ↔
      EcConditions .der a key repr sig := Ecdsa.Named.accepts_iff .der a key repr sig .empty

/-- The ML-DSA part comes first in both byte strings. Its exact widths are in
`MlDispatch.Conditions`. All remaining bytes must form the specified ECDSA key and signature. -/
def Conditions (form : Encoding) (i : Instance) (key message sig ctx : Bytes) : Prop :=
  let repr := Representative.wire i message ctx ctx.size.toUInt8
  ctx.size ≤ 255 ∧ ∃ mk ek ms es : Bytes, key = mk ++ ek ∧ sig = ms ++ es ∧
    MlDispatch.Conditions i.algorithm.MLDSA mk repr ms i.label.toUTF8 ∧
    EcConditions form i.algorithm.Trad ek repr es

theorem accepts_iff (form : Encoding) (i : Instance) (key message sig ctx : Bytes) :
    Sig.verify (dispatch form i.algorithm) key message sig ctx = true ↔
      Conditions form i key message sig ctx := by
  cases form with
  | fixed =>
    rw [dispatch, verify_composite_iff]
    simp only [Conditions, ← Representative.wire_eq]
    apply and_congr_right
    intro _
    constructor
    · rintro ⟨mk, ek, ms, es, joinedK, joinedS, ⟨_, _, ml⟩, _, _, ec⟩
      exact ⟨mk, ek, ms, es, joinedK, joinedS, (ml_iff ..).mp ml, (fixed_iff ..).mp ec⟩
    · rintro ⟨mk, ek, ms, es, joinedK, joinedS, ml, ec⟩
      have verified := (fixed_iff ..).mpr ec
      have sizes := Ecdsa.size_of_verifyFixed verified
      exact ⟨mk, ek, ms, es, joinedK, joinedS, ⟨ml.2.1, ml.2.2.1, (ml_iff ..).mpr ml⟩,
        sizes.1, sizes.2, verified⟩
  | der =>
    simp only [dispatch, Sig.verify, Composite.Verify, Composite.DeserializePublicKey,
      Composite.DeserializeSignatureValue, Bool.and_eq_true, decide_eq_true_eq, and_assoc,
      Conditions, Representative.wire_eq, ml_iff, der_iff]
    apply and_congr_right
    intro _
    constructor
    · rintro ⟨ml, ec⟩
      exact ⟨_, _, _, _, by simp, by simp, ml, ec⟩
    · rintro ⟨mk, ek, ms, es, rfl, rfl, ml, ec⟩
      rw [ByteArray.extract_append_eq_left ml.2.1.symm, ByteArray.extract_append_eq_left ml.2.2.1.symm,
        ByteArray.extract_append_eq_right ml.2.1.symm ByteArray.size_append,
        ByteArray.extract_append_eq_right ml.2.2.1.symm ByteArray.size_append]
      exact ⟨ml, ec⟩

theorem refuses_iff (form : Encoding) (i : Instance) (key message sig ctx : Bytes) :
    Sig.verify (dispatch form i.algorithm) key message sig ctx = false ↔
      ¬ Conditions form i key message sig ctx := by
  rw [Bool.eq_false_iff]
  exact not_congr (accepts_iff form i key message sig ctx)

end SafeVote.Sig.CompositeVerdict
