import Mathlib.Algebra.Group.Basic
import SafeVote.Sig.Ed25519

/-! The runtime's Ed25519 multiplication scans the scalar from its least significant bit.
After each step the two registers represent the processed low bits and the next power of two. -/

namespace CurveProof.Ed
open SafeVote.Sig.Ed25519

private def step (s : Nat) (pair : Point × Point) (i : Nat) : Point × Point :=
  (if s.testBit i then point_add pair.1 pair.2 else pair.1, point_add pair.2 pair.2)

private theorem mul_fold (s : Nat) (P : Point) :
    point_mul s P = ((List.range' 0 (s.log2+1)).foldl (step s) (neutral,P)).1 := by
  simp only [point_mul, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.div_one]
  have loop (xs : List Nat) (f : Nat → Point × Point → Id (ForInStep (Point × Point)))
      (hf : ∀ i r, f i r = pure (.yield (step s r i))) :
      forIn xs (neutral,P) f = pure (xs.foldl (step s) (neutral,P)) := by
    rw [show f = _ from funext (fun i => funext (hf i))]
    apply List.forIn_pure_yield_eq_foldl
  rw [loop]
  · rfl
  · intro i r
    cases bit : s.testBit i <;> simp [step,bit]

/-- The shipped multiplication computes the natural scalar action whenever its neutral point
and point addition represent the target monoid's identity and addition. -/
theorem mul_rep {G : Type*} [AddCommMonoid G] (R : Point → G → Prop) (identity : R neutral 0)
    (addition : ∀ {p q x y}, R p x → R q y → R (point_add p q) (x + y))
    (s : Nat) (P : Point) (x : G) (h : R P x) : R (point_mul s P) (s • x) := by
  have invariant (k : Nat) :
      let pair := (List.range' 0 k).foldl (step s) (neutral,P)
      R pair.1 ((s % 2^k) • x) ∧ R pair.2 ((2^k : Nat) • x) := by
    induction k with
    | zero => simpa [Nat.mod_one, one_nsmul] using And.intro identity h
    | succ k ih =>
      obtain ⟨acc, base⟩ := ih
      rw [List.range'_1_concat, List.foldl_append]
      simp only [Nat.zero_add, List.foldl_cons, List.foldl_nil, step]
      constructor
      · rw [Nat.mod_pow_succ]
        cases bit : s.testBit k with
        | true =>
          have one : s / 2^k % 2 = 1 := by simpa [Nat.testBit_eq_decide_div_mod_eq] using bit
          simpa only [bit, ite_true, one, Nat.mul_one, add_nsmul] using addition acc base
        | false =>
          have ne : s / 2^k % 2 ≠ 1 := by simpa [Nat.testBit_eq_decide_div_mod_eq] using bit
          have zero : s / 2^k % 2 = 0 := by omega
          simpa only [bit, Bool.false_eq_true, ite_false, zero, Nat.mul_zero, Nat.add_zero] using acc
      · simpa only [Nat.pow_succ, Nat.mul_two, add_nsmul] using addition base base
  rw [mul_fold]
  simpa only [Nat.mod_eq_of_lt (Nat.lt_log2_self (n := s))] using (invariant (s.log2+1)).1

end CurveProof.Ed
