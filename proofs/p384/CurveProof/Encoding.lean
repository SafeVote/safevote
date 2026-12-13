import SafeVote.Profile.P384
import SafeVote.Profile.FixedDecode
import Mathlib.Algebra.Field.ZMod
import Mathlib.Algebra.Ring.Commute

/-! Compressed P-384 encodings distinguish the members of the runtime suite.
The two square roots at one x have opposite parity unless they coincide. -/
namespace CurveProof
open SafeVote SafeVote.Profile
open SafeVote.Sig.Ecdsa (Point)

private abbrev curve := SafeVote.Sig.Ecdsa.P384
open SafeVote.Profile.P384 (suite)

theorem encode_size (a : Point) : (suite.encode a).size = suite.eltBytes := by
  cases a with
  | infinity => decide
  | affine x y =>
    change ((ByteArray.empty.push (2 + y % 2).toUInt8) ++ fixed 48 x).size = 49
    rw [ByteArray.size_append, fixed_size]
    rfl

theorem challenge_lt (m : Bytes) : suite.challenge m < suite.q :=
  Nat.mod_lt _ (by decide : 0 < curve.n)

private theorem coordinates {x y : Nat} (h : suite.member (.affine x y) = true) :
    (x < curve.p ∧ y < curve.p) ∧ y ^ 2 % curve.p = (x ^ 3 + curve.a * x + curve.b) % curve.p := by
  have raw : curve.validPublicKey (.affine x y) &&
      (curve.combination 0 curve.n (.affine x y) == .infinity) = true := h
  simp only [Bool.and_eq_true] at raw
  simpa only [SafeVote.Sig.Ecdsa.Curve.validPublicKey, Bool.and_eq_true, decide_eq_true_eq,
    beq_iff_eq] using raw.1

private def tag (y : Nat) := ByteArray.empty.push (2 + y % 2).toUInt8

private theorem tag_value (y : Nat) : ((tag y)[0]!).toNat = 2 + y % 2 := by
  have h : y % 2 = 0 ∨ y % 2 = 1 := by omega
  rcases h with h | h <;> simp only [tag, h] <;> rfl

private theorem finite_ne_infinity (x y : Nat) : suite.encode (.affine x y) ≠ suite.encode .infinity := by
  intro eq
  change tag y ++ fixed 48 x = (ByteArray.empty.push 0) ++ zeros 48 at eq
  have tags := (append_inj eq (by rfl)).1
  have numbers := congrArg (fun b : Bytes => (b[0]!).toNat) tags
  change ((tag y)[0]!).toNat = 0 at numbers
  rw [tag_value] at numbers
  omega

section
-- The certificate for the concrete protocol prime is supplied by the caller.
set_option linter.concreteInstances false
variable [Fact (Nat.Prime SafeVote.Sig.Ecdsa.P384.p)]

private theorem roots {a b : Nat} (ha : a < curve.p) (hb : b < curve.p)
    (squares : a ^ 2 % curve.p = b ^ 2 % curve.p) (parity : a % 2 = b % 2) : a = b := by
  have sq : (a : ZMod curve.p) ^ 2 = (b : ZMod curve.p) ^ 2 := by
    simpa only [Nat.cast_pow] using (ZMod.natCast_eq_natCast_iff' _ _ curve.p).2 squares
  rcases sq_eq_sq_iff_eq_or_eq_neg.mp sq with equal | neg
  · simpa only [Nat.mod_eq_of_lt ha, Nat.mod_eq_of_lt hb] using
      (ZMod.natCast_eq_natCast_iff' _ _ curve.p).1 equal
  · have zero : ((a + b : Nat) : ZMod curve.p) = ((0 : Nat) : ZMod curve.p) := by
      rw [Nat.cast_add, neg, neg_add_cancel, Nat.cast_zero]
    have hm := (ZMod.natCast_eq_natCast_iff' _ _ curve.p).1 zero
    rw [Nat.zero_mod] at hm
    by_cases small : a + b < curve.p
    · rw [Nat.mod_eq_of_lt small] at hm
      omega
    · rw [Nat.mod_eq_sub_mod (Nat.le_of_not_lt small), Nat.mod_eq_of_lt (by omega)] at hm
      have odd : curve.p % 2 = 1 := by decide
      omega

theorem encode_injective {a b : Point} (ha : suite.member a = true) (hb : suite.member b = true)
    (eq : suite.encode a = suite.encode b) : a = b := by
  cases a with
  | infinity =>
    cases b with
    | infinity => rfl
    | affine x y => exact False.elim (finite_ne_infinity x y eq.symm)
  | affine x y =>
    cases b with
    | infinity => exact False.elim (finite_ne_infinity x y eq)
    | affine u v =>
      obtain ⟨⟨hx,hy⟩, hs⟩ := coordinates ha
      obtain ⟨⟨hu,hv⟩, ht⟩ := coordinates hb
      change tag y ++ fixed 48 x = tag v ++ fixed 48 u at eq
      obtain ⟨tags, xs⟩ := append_inj_right eq ((fixed_size ..).trans (fixed_size ..).symm)
      have range : curve.p < 256 ^ 48 := by decide
      have xeq := congrArg num xs
      rw [num_fixed (hx.trans range), num_fixed (hu.trans range)] at xeq
      subst u
      have same := congrArg (fun t : Bytes => (t[0]!).toNat) tags
      have parity : y % 2 = v % 2 := Nat.add_left_cancel ((tag_value y).symm.trans (same.trans (tag_value v)))
      rw [roots hy hv (hs.trans ht.symm) parity]

end
end CurveProof
