import SafeVote.Sig.KeccakSteps
import SafeVote.Sig.KeccakConstants
import SafeVote.Sig.KeccakRho

/-! FIPS 202 §§3.2.5–3.3. The round constant enters only lane (0,0).
The 1600-bit permutation applies 24 rounds in increasing index order. -/

namespace SafeVote.Sig.KeccakSpec

def iota (g : Grid) (i : Nat) : Grid := fun x y =>
  if x = 0 ∧ y = 0 then g x y ^^^ roundK i else g x y

theorem iota_eq (s : Keccak.State) (i : Nat) (hi : i < 24) :
    view (Keccak.ι s i) = iota (view s) i := by
  funext x y
  unfold iota
  rw [← roundK_eq i hi]
  have indices (z : Fin 5) : z = 0 ∨ z = 1 ∨ z = 2 ∨ z = 3 ∨ z = 4 := by omega
  rcases indices x with rfl | rfl | rfl | rfl | rfl <;>
    rcases indices y with rfl | rfl | rfl | rfl | rfl <;> rfl

def round (g : Grid) (i : Nat) : Grid := iota (chi (pi (rho (theta g)))) i

theorem round_eq (s : Keccak.State) (i : Nat) (hi : i < 24) :
    view (Keccak.Rnd s i) = round (view s) i := by
  rw [Keccak.Rnd, iota_eq _ i hi, chi_eq, pi_eq, rho_eq, theta_eq, round]

def permute (g : Grid) : Grid := (List.range 24).foldl round g

private theorem rounds_eq (s : Keccak.State) (n : Nat) (hn : n ≤ 24) :
    view ((List.range n).foldl Keccak.Rnd s) = (List.range n).foldl round (view s) := by
  induction n with
  | zero => rfl
  | succ n ih =>
    simp only [List.range_succ, List.foldl_append, List.foldl_cons, List.foldl_nil]
    rw [round_eq _ n (by omega), ih (by omega)]

theorem permute_eq (s : Keccak.State) : view (Keccak.keccakP s) = permute (view s) := by
  have loop : Keccak.keccakP s = (List.range 24).foldl Keccak.Rnd s := by
    change forIn (m := Id) [0:24] s (fun i a => pure (.yield (Keccak.Rnd a i))) = _
    simp [Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size, List.range_eq_range']
    rfl
  rw [loop]
  exact rounds_eq s 24 (by decide)

end SafeVote.Sig.KeccakSpec
