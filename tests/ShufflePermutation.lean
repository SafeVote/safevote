import SafeVote.Format2.ShufflePermutation

/-! A matrix with unit row sums can pass every Boolean batch product while
    failing on another input over the same scalar field. -/
namespace SafeVote.Tests.ShufflePermutation
open Profile Format2.ShufflePermutation Lean.Grind

local instance : NeZero q := ⟨Nat.ne_of_gt q_pos⟩

private def triple (a b c : α) (i : Fin 3) : α :=
  match i.val with
  | 0 => a
  | 1 => b
  | _ => c

private def matrix : Matrix 3 :=
  triple (triple 1 1 (-1)) (triple 1 0 0) (triple 0 0 1)

private theorem product3 (v : Vector 3) : product v = v 0 * (v 1 * (v 2 * 1)) := rfl

private theorem first (v : Vector 3) : applyMatrix matrix v 0 = v 0 + v 1 - v 2 := by
  change 1 * v 0 + (1 * v 1 + (-1 * v 2 + 0)) = _
  grind

private theorem second (v : Vector 3) : applyMatrix matrix v 1 = v 0 := by
  change 1 * v 0 + (0 * v 1 + (0 * v 2 + 0)) = _
  grind

private theorem third (v : Vector 3) : applyMatrix matrix v 2 = v 2 := by
  change 0 * v 0 + (0 * v 1 + (1 * v 2 + 0)) = _
  grind

-- Each row sums to one, as required by the permutation criterion.
example : ∀ i, applyMatrix matrix (fun _ => 1) i = 1 := by
  intro i
  refine Fin.cases ?_ (fun j => Fin.cases ?_ (fun k => Fin.cases ?_ (fun l => Fin.elim0 l) k) j) i
  · rw [first]; grind
  · exact second _
  · exact third _

private def bit (b : Bool) : Scalar := if b then 1 else 0

-- Quantification over three independent Booleans covers all eight inputs.
example (a b c : Bool) : let v := triple (bit a) (bit b) (bit c)
    product (applyMatrix matrix v) = product v := by
  dsimp only
  rw [product3, product3 (triple _ _ _), first, second, third]
  change (bit a + bit b - bit c) * (bit a * (bit c * 1)) = bit a * (bit b * (bit c * 1))
  cases a <;> cases b <;> cases c <;> simp only [bit, ↓reduceIte, Bool.false_eq_true] <;> grind

-- On (1,1,2) the matrix returns (0,1,2); the input product is two.
example : let v : Vector 3 := triple 1 1 2
    product (applyMatrix matrix v) ≠ product v := by
  dsimp only
  rw [product3, product3 (triple _ _ _), first, second, third]
  change ((1 : Scalar) + 1 - 2) * (1 * (2 * 1)) ≠ 1 * (1 * (2 * 1))
  have bound := q_large
  have two_ne : (2 : Scalar) ≠ 0 := by
    intro h
    have eq := congrArg Fin.val h
    change 2 % q = 0 % q at eq
    rw [Nat.mod_eq_of_lt (show 2 < q by omega), Nat.zero_mod] at eq
    contradiction
  have add : (1 : Scalar) + 1 = 2 := by
    apply Fin.ext
    change (1 % q + 1 % q) % q = 2 % q
    rw [Nat.mod_eq_of_lt one_lt_q]
  rw [add, Fin.sub_self, Semiring.zero_mul, Semiring.one_mul, Semiring.mul_one, Semiring.one_mul]
  exact Ne.symm two_ne

end SafeVote.Tests.ShufflePermutation
