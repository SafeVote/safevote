import Mathlib.Algebra.Group.Basic
import SafeVote.Sig.Ecdsa

/-! Correctness of the runtime's public scalar scan, conditional on coordinate
operations representing the corresponding additive group operations. -/

namespace CurveProof
open SafeVote.Sig.Ecdsa

private def pairStep (c : Curve) (u v height : Nat) (q r : Projective) (i : Nat) : Projective :=
  match u.testBit (height - i), v.testBit (height - i) with
  | true, true => c.add (c.double r) (c.add c.G.toProjective q)
  | true, false => c.add (c.double r) c.G.toProjective
  | false, true => c.add (c.double r) q
  | false, false => c.double r

private theorem pair_fold (c : Curve) (u v : Nat) (q : Point) :
    c.combination u v q = c.toAffine ((List.range' 0 ((max u v).log2 + 1)).foldl
      (pairStep c u v (max u v).log2 q.toProjective) Projective.infinity) := by
  simp only [Curve.combination, Curve.combinationWith, Nat.add_sub_cancel,
    Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size, Nat.sub_zero, Nat.div_one]
  let step := pairStep c u v (max u v).log2 q.toProjective
  have loop (xs : List Nat) (f : Nat → Projective → Id (ForInStep Projective))
      (hf : ∀ i r, f i r = pure (.yield (step r i))) :
      forIn xs Projective.infinity f = pure (xs.foldl step Projective.infinity) := by
    rw [show f = _ from funext (fun i => funext (hf i))]
    apply List.forIn_pure_yield_eq_foldl
  rw [loop]
  · rfl
  · intro i r
    cases bu : u.testBit ((max u v).log2 - i) <;>
      cases bv : v.testBit ((max u v).log2 - i) <;> simp [step, pairStep, bu, bv]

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
      R ((List.range' 0 k).foldl (pairStep c 0 n n.log2 q.toProjective) Projective.infinity)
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
        simpa [pairStep, bit] using addition (doubling prev) hq
      | false =>
        simp only [bit, Bool.false_eq_true, ite_false, Nat.add_zero] at digits
        rw [digits, add_nsmul]
        simpa [pairStep, bit] using doubling prev
  rw [pair_fold, Nat.zero_max]
  apply affine
  simpa using invariant (n.log2+1) (by omega)

/-- The two-scalar runtime scan represents the sum of both scalar multiples. Each iteration
doubles the sum of the two prefixes read so far, then adds the points selected by the next bits. -/
theorem combination_nsmul {G : Type*} [AddCommMonoid G] (c : Curve)
    (R : Projective → G → Prop) (A : Point → G → Prop)
    (identity : R .infinity 0)
    (addition : ∀ {p q x y}, R p x → R q y → R (c.add p q) (x + y))
    (doubling : ∀ {p x}, R p x → R (c.double p) (x + x))
    (affine : ∀ {p x}, R p x → A (c.toAffine p) x)
    (u v : Nat) (q : Point) (g x : G) (hg : R c.G.toProjective g) (hq : R q.toProjective x) :
    A (c.combination u v q) (u • g + v • x) := by
  let h := (max u v).log2
  have top : max u v < 2^(h+1) := Nat.lt_log2_self
  have hu := Nat.lt_of_le_of_lt (Nat.le_max_left u v) top
  have hv := Nat.lt_of_le_of_lt (Nat.le_max_right u v) top
  have invariant (k : Nat) (bound : k ≤ h+1) :
      R ((List.range' 0 k).foldl (pairStep c u v h q.toProjective) Projective.infinity)
        ((u / 2^(h+1-k)) • g + (v / 2^(h+1-k)) • x) := by
    induction k with
    | zero => simpa [Nat.div_eq_of_lt hu, Nat.div_eq_of_lt hv] using identity
    | succ k ih =>
      have prev := ih (by omega)
      have hd : h+1-k = h-k+1 := by omega
      have lo : h+1-(k+1) = h-k := by omega
      rw [hd] at prev
      rw [lo, List.range'_1_concat, List.foldl_append]
      simp only [Nat.zero_add, List.foldl_cons, List.foldl_nil]
      have du := nextPrefix u (h-k)
      have dv := nextPrefix v (h-k)
      cases bu : u.testBit (h-k) <;> cases bv : v.testBit (h-k)
      all_goals
        simp only [bu, bv, Bool.false_eq_true, ite_false, ite_true, Nat.add_zero] at du dv
        rw [du, dv]
        simp only [pairStep, bu, bv, add_nsmul, one_nsmul]
      · simpa only [add_assoc, add_comm, add_left_comm] using doubling prev
      · simpa only [add_assoc, add_comm, add_left_comm] using addition (doubling prev) hq
      · simpa only [add_assoc, add_comm, add_left_comm] using addition (doubling prev) hg
      · simpa only [add_assoc, add_comm, add_left_comm] using addition (doubling prev) (addition hg hq)
  rw [pair_fold]
  apply affine
  simpa [h] using invariant (h+1) (by omega)

end CurveProof
