import CurveProof.Add
import CurveProof.Combination
import CurveProof.Composite
import CurveProof.Domains
import CurveProof.EdBase
import CurveProof.EdDecode
import CurveProof.EdEquality
import CurveProof.EdGroup
import CurveProof.EdScalar
import CurveProof.Encoding
import CurveProof.Generator
import CurveProof.Scalars

/-! Transfer Mathlib's group laws to the actual P-384 operations compiled
into SafeVote. The runtime admits the points killed by the registered order.
Closure needs no assumption about the cardinality of the entire curve. -/
namespace CurveProof.P384
open SafeVote.Sig.Ecdsa (Point P384)
open SafeVote.Profile.P384 (suite)

instance : Fact P384.p.Prime := d384.fieldPrime
instance : (Short.curve P384).IsElliptic := d384.smooth

abbrev curve := Short.curve P384
abbrev Canonical := Short.Canonical P384
abbrev toMathlib := Short.toMathlib P384
abbrev fromMathlib := Short.fromMathlib P384
abbrev equiv := Short.equiv P384

theorem mul_from (x y : curve.Point) :
    suite.mul (fromMathlib x) (fromMathlib y) = fromMathlib (x + y) :=
  Short.Rep.toAffine P384 (Short.add_rep P384 (Short.rep_from P384 x) (Short.rep_from P384 y))

theorem power_from (x : curve.Point) (n : Nat) :
    suite.power (fromMathlib x) n = fromMathlib (n • x) :=
  combination_zero_nsmul P384 (Short.Rep P384) (fun P a => P = fromMathlib a)
    (by change (0 : Int) = 0; rfl) (Short.add_rep P384) (Short.double_rep P384)
    (Short.Rep.toAffine P384) n _ x (Short.rep_from P384 x)

private theorem infinity_iff (P : Point) : (P == .infinity) = true ↔ P = .infinity := by
  cases P with
  | infinity => exact iff_of_true rfl rfl
  | affine => exact iff_of_false Bool.false_ne_true (by intro h; cases h)

theorem canonical_of_member {P : Point} (h : suite.member P = true) : Canonical P := by
  cases P with
  | infinity => trivial
  | affine x y =>
    change (false || (P384.validPublicKey (.affine x y) && _)) = true at h
    exact (Bool.and_eq_true _ _ |>.mp h).1

private theorem from_infinity (x : curve.Point) : fromMathlib x = .infinity ↔ x = 0 := by
  cases x with
  | zero => exact iff_of_true rfl rfl
  | some => exact iff_of_false (by intro h; cases h) (by intro h; cases h)

theorem member_from (x : curve.Point) :
    suite.member (fromMathlib x) = true ↔ suite.q • x = 0 := by
  cases x with
  | zero => exact iff_of_true rfl (nsmul_zero suite.q)
  | some x y h =>
    let a : curve.Point := .some x y h
    have valid : P384.validPublicKey (fromMathlib a) = true := Short.fromMathlib_canonical P384 a
    change (false || (P384.validPublicKey (fromMathlib a) &&
      (suite.power (fromMathlib a) suite.q == .infinity))) = true ↔ _
    rw [valid, power_from, Bool.true_and, Bool.false_or, infinity_iff]
    exact from_infinity (suite.q • a)

theorem member_view {P : Point} (h : suite.member P = true) :
    ∃ x : curve.Point, P = fromMathlib x ∧ suite.q • x = 0 := by
  let x := toMathlib P (canonical_of_member h)
  have he : fromMathlib x = P := Short.fromMathlib_toMathlib P384 _ _
  exact ⟨x, he.symm, (member_from x).mp (he.symm ▸ h)⟩

/-- All obligations for the same suite used to verify ballots and tallies. -/
theorem laws : suite.Laws where
  one_lt_q := Scalars.one_lt_q
  inverse := Scalars.inverse
  q_fits := Scalars.q_fits
  member_one := rfl
  member_g := CurveProof.member_g
  member_gInv := CurveProof.member_gInv
  member_mul := by
    intro a b ha hb
    obtain ⟨x,rfl,hx⟩ := member_view ha
    obtain ⟨y,rfl,hy⟩ := member_view hb
    rw [mul_from, member_from, nsmul_add, hx, hy, add_zero]
  member_power := by
    intro a ha n
    obtain ⟨x,rfl,hx⟩ := member_view ha
    rw [power_from, member_from, smul_comm, hx, nsmul_zero]
  mul_assoc := by
    intro a b c ha hb hc
    obtain ⟨x,rfl,_⟩ := member_view ha
    obtain ⟨y,rfl,_⟩ := member_view hb
    obtain ⟨z,rfl,_⟩ := member_view hc
    simp only [mul_from, add_assoc]
  mul_comm := by
    intro a b ha hb
    obtain ⟨x,rfl,_⟩ := member_view ha
    obtain ⟨y,rfl,_⟩ := member_view hb
    rw [mul_from, mul_from, add_comm]
  mul_one := by
    intro a ha
    obtain ⟨x,rfl,_⟩ := member_view ha
    rw [show suite.one = fromMathlib 0 from rfl, mul_from, add_zero]
  power_zero := by
    intro a ha
    obtain ⟨x,rfl,_⟩ := member_view ha
    rw [power_from, zero_nsmul]
    rfl
  power_succ := by
    intro a ha n
    obtain ⟨x,rfl,_⟩ := member_view ha
    rw [power_from, power_from, mul_from, add_smul, one_smul]
  order := by
    intro a ha
    obtain ⟨x,rfl,hx⟩ := member_view ha
    rw [power_from, hx]
    rfl
  g_ne_one := CurveProof.g_ne_one
  gInv_mul := CurveProof.gInv_mul
  encode_size := CurveProof.encode_size
  encode_injective := CurveProof.encode_injective
  challenge_lt := CurveProof.challenge_lt

end CurveProof.P384
