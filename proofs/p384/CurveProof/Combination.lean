import Mathlib.Algebra.Group.Basic
import SafeVote.Sig.Ecdsa

/-! Correctness of the runtime's public scalar scan, conditional on coordinate
operations representing the corresponding additive group operations. -/

namespace CurveProof
open SafeVote.Sig.Ecdsa

private def step (c : Curve) (n : Nat) (q r : Projective) (i : Nat) : Projective :=
  if n.testBit (n.log2 - i) then c.add (c.double r) q else c.double r

/-- With a zero first scalar, only the two branches for doubling and adding Q are reachable. -/
private theorem combination_fold (c : Curve) (n : Nat) (q : Point) :
    c.combination 0 n q = c.toAffine
      ((List.range' 0 (n.log2 + 1)).foldl (step c n q.toProjective) Projective.infinity) := by
  simp only [Curve.combination, Curve.combinationWith, Nat.zero_max, Nat.zero_testBit,
    Nat.add_sub_cancel, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.div_one]
  have loop (xs : List Nat) (f : Nat → Projective → Id (ForInStep Projective))
      (hf : ∀ i r, f i r = pure (.yield (step c n q.toProjective r i))) :
      forIn xs Projective.infinity f =
        pure (xs.foldl (step c n q.toProjective) Projective.infinity) := by
    rw [show f = _ from funext (fun i => funext (hf i))]
    apply List.forIn_pure_yield_eq_foldl
  rw [loop]
  · rfl
  · intro i r
    cases bit : n.testBit (n.log2 - i) <;> simp [step, bit]

private theorem nextPrefix (n k : Nat) :
    n / 2^k = n / 2^(k+1) + n / 2^(k+1) + (if n.testBit k then 1 else 0) := by
  rw [Nat.pow_succ, ← Nat.div_div_eq_div_mul, Nat.testBit_eq_decide_div_mod_eq]
  split <;> simp_all <;> omega

/-- Natural scalar multiplication for any represented input, including infinity and scalar zero.
After k iterations, the accumulator represents the k highest bits read so far. -/
theorem combination_zero_nsmul {G : Type*} [AddMonoid G] (c : Curve)
    (R : Projective → G → Prop) (A : Point → G → Prop)
    (identity : R .infinity 0)
    (addition : ∀ {p q x y}, R p x → R q y → R (c.add p q) (x + y))
    (doubling : ∀ {p x}, R p x → R (c.double p) (x + x))
    (affine : ∀ {p x}, R p x → A (c.toAffine p) x)
    (n : Nat) (q : Point) (x : G) (hq : R q.toProjective x) :
    A (c.combination 0 n q) (n • x) := by
  have invariant (k : Nat) (bound : k ≤ n.log2 + 1) :
      R ((List.range' 0 k).foldl (step c n q.toProjective) Projective.infinity)
        ((n / 2^(n.log2 + 1 - k)) • x) := by
    induction k with
    | zero =>
      simpa [Nat.div_eq_of_lt (Nat.lt_log2_self (n := n))] using identity
    | succ k ih =>
      have prev := ih (by omega)
      have hd : n.log2 + 1 - k = n.log2 - k + 1 := by omega
      have lo : n.log2 + 1 - (k+1) = n.log2 - k := by omega
      rw [hd] at prev
      rw [lo, List.range'_1_concat, List.foldl_append]
      simp only [Nat.zero_add, List.foldl_cons, List.foldl_nil]
      have digits := nextPrefix n (n.log2-k)
      cases bit : n.testBit (n.log2-k) with
      | true =>
        simp only [bit, ite_true] at digits
        rw [digits, add_nsmul, add_nsmul, one_nsmul]
        simpa [step, bit] using addition (doubling prev) hq
      | false =>
        simp only [bit, Bool.false_eq_true, ite_false, Nat.add_zero] at digits
        rw [digits, add_nsmul]
        simpa [step, bit] using doubling prev
  rw [combination_fold]
  apply affine
  simpa using invariant (n.log2+1) (by omega)

end CurveProof
