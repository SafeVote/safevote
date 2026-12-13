import Mathlib.Algebra.Field.ZMod
import SafeVote.Sig.InverseProof

/-! Connect the bounded Euclidean loop used by the runtime to the inverse in
the prime field. The loop invariant and bit-length fuel proof are in
`SafeVote.Sig.InverseProof`. -/
namespace CurveProof
open SafeVote.Sig.Ecdsa

/-- Every nonzero reduced field element has a successful Euclidean inverse
within the runtime's existing iteration budget. -/
theorem inverse_prime {z p : Nat} [hp : Fact p.Prime] (pos : 0 < z) (lt : z < p) :
    ∃ w, inverse z p = some w ∧ w < p ∧ z * w % p = 1 := by
  have coprime := (Nat.coprime_of_lt_prime (Nat.ne_of_gt pos) lt hp.out).symm
  obtain ⟨w, returned⟩ := inverse_complete pos lt coprime
  exact ⟨w, returned, (inverse_some returned).2.2⟩

/-- The natural number actually returned by the runtime is the canonical
representative of Mathlib's field inverse. -/
theorem inverse_eq_zmod {z p : Nat} [Fact p.Prime] (pos : 0 < z) (lt : z < p) :
    inverse z p = some ((z : ZMod p)⁻¹).val := by
  obtain ⟨w, returned, bound, product⟩ := inverse_prime pos lt
  have mul : (z : ZMod p) * (w : ZMod p) = 1 := by
    simpa only [ZMod.natCast_mod, Nat.cast_mul, Nat.cast_one] using
      congrArg (fun n : Nat => (n : ZMod p)) product
  have field := congrArg ZMod.val (ZMod.inv_eq_of_mul_eq_one p _ _ mul)
  rw [ZMod.val_natCast_of_lt bound] at field
  rwa [field]

private theorem coordinate {p : Nat} [Fact p.Prime] (x : Int) (u : ZMod p) :
    (x * (u.val : Int) % p).toNat = ((x : ZMod p) * u).val := by
  have encoded := congrArg Int.toNat (ZMod.val_intCast (n := p) (x * (u.val : Int)))
  simpa only [Int.toNat_natCast, Int.cast_mul, Int.cast_natCast, ZMod.natCast_zmod_val]
    using encoded.symm

/-- Runtime conversion uses ordinary affine coordinates X/Z and Y/Z. Only
the denominator must be reduced; the numerators may be arbitrary signed integers. -/
theorem toAffine_nonzero (c : Curve) [Fact c.p.Prime] (P : Projective)
    (pos : 0 < P.Z) (lt : P.Z < (c.p : Int)) :
    c.toAffine P = .affine ((P.X : ZMod c.p) / (P.Z : ZMod c.p)).val
      ((P.Y : ZMod c.p) / (P.Z : ZMod c.p)).val := by
  have cast : (P.Z.toNat : ZMod c.p) = (P.Z : ZMod c.p) := by
    rw [← Int.cast_natCast, Int.toNat_of_nonneg (Int.le_of_lt pos)]
  simp only [Curve.toAffine, inverse_eq_zmod (z := P.Z.toNat) (p := c.p) (by omega) (by omega),
    cast, coordinate, div_eq_mul_inv]

/-- A zero projective denominator takes the runtime's infinity branch. -/
theorem toAffine_zero (c : Curve) (P : Projective) (zero : P.Z = 0) :
    c.toAffine P = .infinity := by
  simp [Curve.toAffine, zero, inverse]

end CurveProof
