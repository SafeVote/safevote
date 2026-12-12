import SafeVote.Sig.Ecdsa
import Init.Data.Range.Lemmas

/-! Soundness of the extended Euclidean inverse used by the ECDSA verifier. -/
namespace SafeVote.Sig.Ecdsa

private abbrev State := Int × Int × Int × Int

private def step (_ : Nat) (s : State) : Id (ForInStep State) :=
  let (i, j, y₂, y₁) := s
  if j > 0 then
    let q := i / j
    .yield (j, i - j*q, y₁, y₂ - y₁*q)
  else .yield s

/-- The current remainders are multiples of the input modulo the modulus. -/
private def Inv (a z : Int) (s : State) : Prop :=
  s.1 % a = (z * s.2.2.1) % a ∧ s.2.1 % a = (z * s.2.2.2) % a

private theorem update {a z i j y₂ y₁ : Int} (q : Int)
    (first : i % a = z*y₂ % a) (second : j % a = z*y₁ % a) :
    (i - j*q) % a = (z * (y₂ - y₁*q)) % a := by
  rw [Int.mul_sub, ← Int.mul_assoc, Int.sub_emod, Int.sub_emod (z*y₂),
    Int.mul_emod j, Int.mul_emod (z*y₁), first, second]

private theorem walk (indices : List Nat) {a z : Int} (s : State) (inv : Inv a z s) :
    Inv a z ((forIn indices s step : Id State).run) := by
  induction indices generalizing s with
  | nil => exact inv
  | cons x xs ih =>
    rcases s with ⟨i, j, y₂, y₁⟩
    rw [List.forIn_cons]
    by_cases active : j > 0
    · simp only [step, active, ↓reduceIte, bind]
      exact ih _ ⟨inv.2, update _ inv.1 inv.2⟩
    · simp only [step, active, ↓reduceIte, bind]
      exact ih _ inv

/-- Every successful return is a reduced multiplicative inverse. This holds for
    arbitrary natural inputs, including composite moduli. -/
theorem inverse_some {a z w : Nat} (h : inverse z a = some w) :
    0 < z ∧ z < a ∧ w < a ∧ z * w % a = 1 := by
  unfold inverse at h
  split at h
  · rename_i guard
    simp only [Bool.and_eq_true, decide_eq_true_eq] at guard
    let initial : State := (↑a, ↑z, 0, 1)
    let result := (forIn [:2 * (a.log2 + 1)] initial step : Id State).run
    have inv : Inv (a : Int) z result := by
      unfold result
      rw [Std.Legacy.Range.forIn_eq_forIn_range']
      exact walk _ initial (by simp [Inv, initial])
    change (if decide (result.2.1 > 0) || result.1 != 1 then none
      else some (result.2.2.1 % (a : Int)).toNat) = some w at h
    split at h
    · cases h
    · rename_i finished
      cases h
      simp only [Bool.or_eq_true, decide_eq_true_eq, bne_iff_ne, not_or, Classical.not_not] at finished
      have aPos : (0 : Int) < a := by omega
      have reduced := Int.emod_nonneg result.2.2.1 (by omega : (a : Int) ≠ 0)
      have small := Int.emod_lt_of_pos result.2.2.1 aPos
      refine ⟨guard.1, guard.2, by omega, ?_⟩
      apply Int.ofNat_inj.mp
      rw [Int.natCast_emod, Int.natCast_mul, Int.toNat_of_nonneg reduced]
      rw [Int.mul_emod, Int.emod_emod, ← Int.mul_emod, ← inv.1, finished.2]
      exact Int.emod_eq_of_lt (by decide) (by omega)
  · cases h

/-- The projection of the loop to its two nonnegative remainders. -/
private def remainders : List Nat → Nat → Nat → Nat × Nat
  | [], x, y => (x, y)
  | _ :: rest, x, y =>
    if y = 0 then remainders rest x y else remainders rest y (x % y)

private theorem project (indices : List Nat) (x y : Nat) (c d : Int) :
    let final := (forIn indices ((x : Int), (y : Int), c, d) step : Id State).run
    (final.1, final.2.1) = (((remainders indices x y).1 : Int), ((remainders indices x y).2 : Int)) := by
  induction indices generalizing x y c d with
  | nil => rfl
  | cons n rest ih =>
    rw [List.forIn_cons]
    by_cases zero : y = 0
    · subst y
      simpa only [remainders, ite_true, step, Int.natCast_zero, gt_iff_lt, Int.lt_irrefl,
        ↓reduceIte, bind] using ih x 0 c d
    · have active : 0 < (y : Int) := by omega
      have rem : (x : Int) - (y : Int) * ((x : Int) / (y : Int)) = (x % y : Nat) := by
        rw [Int.natCast_emod]
        have := Int.mul_ediv_add_emod (x : Int) (y : Int)
        omega
      simp only [remainders, zero, step, active, ↓reduceIte, bind, rem]
      exact ih _ _ _ _

private theorem halted (indices : List Nat) (x : Nat) : remainders indices x 0 = (x,0) := by
  induction indices with
  | nil => rfl
  | cons _ _ ih => simpa [remainders] using ih

/-- If two steps both run, the new leading remainder is strictly less than
    half the old one. This bounds work by the bit length rather than the modulus. -/
private theorem twice_remainder_lt {x y : Nat} (lt : y < x) (pos : 0 < y) :
    2 * (x % y) < x := by
  by_cases small : 2*y ≤ x
  · have := Nat.mod_lt x pos; omega
  · have r : x - y < y := by omega
    rw [Nat.mod_eq_sub_mod (Nat.le_of_lt lt), Nat.mod_eq_of_lt r]
    omega

private theorem terminate (k : Nat) (indices : List Nat) (x y : Nat)
    (fuel : 2*k ≤ indices.length) (bound : x < 2^k) (lt : y < x) :
    remainders indices x y = (Nat.gcd x y, 0) := by
  induction k generalizing indices x y with
  | zero => simp at bound; omega
  | succ k ih =>
    cases indices with
    | nil => simp at fuel
    | cons n tail =>
      cases tail with
      | nil => simp at fuel; omega
      | cons m rest =>
        by_cases zero : y = 0
        · subst y
          simp [halted]
        · have pos : 0 < y := by omega
          have reduced : 2*(x%y) < x := twice_remainder_lt lt pos
          have first : x.gcd y = y.gcd (x % y) := by
            rw [Nat.gcd_comm x y, Nat.gcd_rec y x, Nat.gcd_comm (x % y) y]
          simp only [remainders, zero, ite_false]
          by_cases finish : x % y = 0
          · simp [finish, halted, first]
          · simp only [finish, ite_false]
            rw [ih, first]
            · congr 1
              rw [Nat.gcd_comm y (x%y), Nat.gcd_rec (x%y) y, Nat.gcd_comm (y%(x%y)) (x%y)]
            · simp only [List.length_cons] at fuel; omega
            · rw [Nat.pow_succ] at bound; omega
            · exact Nat.mod_lt _ (by omega)

/-- The implementation's iteration budget suffices for every coprime input
    in its accepted range. -/
theorem inverse_complete {a z : Nat} (positive : 0 < z) (within : z < a)
    (coprime : Nat.gcd z a = 1) : ∃ w, inverse z a = some w := by
  unfold inverse
  simp only [positive, within, decide_true, Bool.and_self, ↓reduceIte]
  let indices := List.range' 0 (2*(a.log2+1))
  have projected := project indices a z 0 1
  have done : remainders indices a z = (1,0) := by
    rw [terminate (a.log2+1) indices a z (by simp [indices]) Nat.lt_log2_self within]
    rw [Nat.gcd_comm, show z.gcd a = 1 from coprime]
  rw [done] at projected
  have first := congrArg Prod.fst projected
  have second := congrArg Prod.snd projected
  dsimp only at first second
  rw [Std.Legacy.Range.forIn_eq_forIn_range']
  have len : ([:2 * (a.log2+1)] : Std.Legacy.Range).size = 2 * (a.log2+1) := by
    simp [Std.Legacy.Range.size]
  rw [len]
  let result := (forIn indices ((a : Int), (z : Int), (0 : Int), (1 : Int)) step : Id State).run
  change result.1 = (1 : Int) at first
  change result.2.1 = (0 : Int) at second
  change ∃ w, (if decide (result.2.1 > 0) || result.1 != 1 then none
    else some (result.2.2.1 % (a : Int)).toNat) = some w
  simp [first, second]

end SafeVote.Sig.Ecdsa
