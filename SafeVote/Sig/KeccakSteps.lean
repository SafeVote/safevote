import SafeVote.Sig.KeccakState

/-! FIPS 202 Algorithms 1, 3 and 4 on a grid of 64-bit lanes. Arithmetic on
    either grid coordinate is modulo five. -/
namespace SafeVote.Sig.KeccakSpec

private def parity (A : Grid) (x : Fin 5) : BitVec 64 :=
  A x 0 ^^^ A x 1 ^^^ A x 2 ^^^ A x 3 ^^^ A x 4

def theta (A : Grid) : Grid := fun x y =>
  A x y ^^^ (parity A (x - 1) ^^^ (parity A (x + 1)).rotateLeft 1)

def pi (A : Grid) : Grid := fun x y => A (x + 3 * y) x

def chi (A : Grid) : Grid := fun x y =>
  A x y ^^^ (~~~A (x + 1) y &&& A (x + 2) y)

private theorem lane_mod (s : Keccak.State) (x y : Nat) :
    (s.lane x y).toBitVec = view s (Fin.ofNat 5 x) (Fin.ofNat 5 y) := by
  simp only [view, Keccak.State.lane, Fin.ofNat, Nat.mod_mod]

private theorem parity_eq (s : Keccak.State) (x : Nat) :
    (Keccak.C s x).toBitVec = parity (view s) (Fin.ofNat 5 x) := by
  simp only [Keccak.C, UInt64.toBitVec_xor, parity, lane_mod]
  rfl

private theorem rot_one (v : UInt64) : (Keccak.rot v 1).toBitVec = v.toBitVec.rotateLeft 1 := by
  cases v
  rfl

theorem theta_eq (s : Keccak.State) : view (Keccak.θ s) = theta (view s) := by
  funext x y
  rw [Keccak.θ, ofLanes_eq]
  have previous : ∀ i : Fin 5, i - 1 = i + 4 := by decide
  simp only [Keccak.D, UInt64.toBitVec_xor, rot_one, parity_eq, theta, previous]
  rfl

theorem pi_eq (s : Keccak.State) : view (Keccak.π s) = pi (view s) := by
  funext x y
  rw [Keccak.π, ofLanes_eq]
  unfold pi view Keccak.State.lane
  simp only [Fin.add_def, Fin.mul_def, Nat.mod_mod, Nat.add_mod_mod]
  rfl

theorem chi_eq (s : Keccak.State) : view (Keccak.χ s) = chi (view s) := by
  funext x y
  rw [Keccak.χ, ofLanes_eq]
  simp only [UInt64.toBitVec_xor, UInt64.toBitVec_and, UInt64.toBitVec_not, lane_mod, chi,
    Fin.ofNat_val_eq_self]
  rfl

end SafeVote.Sig.KeccakSpec
