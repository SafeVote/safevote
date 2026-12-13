import SafeVote.Sig.MlDispatch

/-! FIPS 204 Algorithms 36 and 40. High bits identify the nearest multiple
of 2γ₂ on the residue circle. At a midpoint the smaller multiple wins.
The last bin wraps to zero across the one-coefficient gap at q. -/
namespace SafeVote.Sig.MlSpec
open MlDispatch (Instance)

def halfWidth : Instance → Int
  | .m44 => 95232
  | .m65 | .m87 => 261888

def levels : Instance → Int
  | .m44 => 44
  | .m65 | .m87 => 16

private def rounded (i : Instance) (x : Int) : Int × Int :=
  let width := 2 * halfWidth i
  let high := (x + halfWidth i - 1) / width
  if high = levels i then (0, x - 8380417) else (high, x - high * width)

def decompose (i : Instance) (r : Nat) : Int × Int := rounded i ((r : Int) % 8380417)

private def centered (width : Int) (x : Int) : Int × Int :=
  let rem := x % width
  let low := if rem > width / 2 then rem - width else rem
  if x - low = 8380416 then (0, low - 1) else ((x - low) / width, low)

private theorem nearest_bin (i : Instance) (x : Int) (lo : 0 ≤ x) (hi : x < 8380417) :
    centered (2 * halfWidth i) x = rounded i x := by
  unfold centered rounded
  by_cases upper : x % (2 * halfWidth i) > 2 * halfWidth i / 2
  all_goals simp only [upper, ite_true, ite_false]
  all_goals split <;> split <;> apply Prod.ext <;> dsimp only
  all_goals cases i <;> simp only [halfWidth, levels] at * <;> omega

theorem decompose_eq (i : Instance) (r : Nat) :
    MlDsa.Decompose i.params r = decompose i r := by
  have bridge := nearest_bin i ((r : Int) % 8380417)
    (Int.emod_nonneg _ (by decide)) (Int.emod_lt_of_pos _ (by decide))
  apply Eq.trans _ bridge
  cases i <;> unfold MlDsa.Decompose MlDsa.modPm centered <;>
    simp only [beq_iff_eq] <;> rfl

/-- The high part is a bin index, and high/low reassemble the original
residue modulo q even in the wrapped bin. -/
theorem decompose_parts (i : Instance) (r : Nat) :
    let (high, low) := decompose i r
    0 ≤ high ∧ high < levels i ∧ -halfWidth i ≤ low ∧ low ≤ halfWidth i ∧
      (high * (2 * halfWidth i) + low) % 8380417 = (r : Int) % 8380417 := by
  have hi := Int.emod_lt_of_pos (r : Int) (by decide : (0 : Int) < 8380417)
  have lo := Int.emod_nonneg (r : Int) (by decide : (8380417 : Int) ≠ 0)
  unfold decompose rounded
  generalize (r : Int) % 8380417 = x at hi lo ⊢
  by_cases wrap : (x + halfWidth i - 1) / (2 * halfWidth i) = levels i
  all_goals simp only [wrap, ite_true, ite_false]
  all_goals cases i <;> simp only [halfWidth, levels] at * <;> omega

/-- A true hint advances one bin on a positive low part and goes back one
bin on a nonpositive low part. Explicit endpoints close the circle. -/
def useHint (i : Instance) (hint : Bool) (r : Nat) : Nat :=
  let (high, low) := decompose i r
  if !hint then high.toNat
  else if 0 < low then (if high + 1 = levels i then 0 else high + 1).toNat
  else (if high = 0 then levels i - 1 else high - 1).toNat

theorem useHint_eq (i : Instance) (hint : Bool) (r : Nat) :
    MlDsa.UseHint i.params hint.toNat r = useHint i hint r := by
  have parts := decompose_parts i r
  have modulus : ((MlDsa.q : Int) - 1) / (2 * (i.params.γ2 : Int)) = levels i := by
    cases i <;> decide
  unfold MlDsa.UseHint useHint
  rw [decompose_eq, modulus]
  generalize decompose i r = pair at parts ⊢
  obtain ⟨high, low⟩ := pair
  obtain ⟨h0, hlt, _⟩ := parts
  cases hint
  · rfl
  · simp only [Bool.toNat_true, beq_self_eq_true, Bool.true_and, Bool.not_true, Bool.false_eq_true,
      ite_false, decide_eq_true_eq]
    by_cases pos : 0 < low <;> simp [pos, Int.le_of_not_gt] <;>
      split <;> cases i <;> simp only [levels] at * <;> omega

/-- Exact ties stay in the lower bin. Crossing the final tie puts the
coefficient in bin zero, whose low part can reach −γ₂. At q−1 it is −1. -/
theorem decompose_boundaries (i : Instance) :
    let g := halfWidth i
    MlDsa.Decompose i.params g.toNat = (0, g) ∧
    MlDsa.Decompose i.params (g.toNat + 1) = (1, 1 - g) ∧
    MlDsa.Decompose i.params (8380416 - g.toNat) = (levels i - 1, g) ∧
    MlDsa.Decompose i.params (8380417 - g.toNat) = (0, -g) ∧
    MlDsa.Decompose i.params 8380416 = (0, -1) := by
  cases i <;> decide

/-- The hint moves from the last bin to zero and from zero to the last bin.
Exactly zero low bits take the downward branch. -/
theorem hint_boundaries (i : Instance) :
    MlDsa.UseHint i.params 1 (8380416 - (halfWidth i).toNat) = 0 ∧
    MlDsa.UseHint i.params 1 0 = (levels i - 1).toNat ∧
    MlDsa.UseHint i.params 1 8380416 = (levels i - 1).toNat := by
  cases i <;> decide

end SafeVote.Sig.MlSpec
