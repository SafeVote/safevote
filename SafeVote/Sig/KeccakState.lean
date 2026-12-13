import SafeVote.Sig.Keccak

/-! FIPS 202 §3.1 arranges the 1600 bits as a 5 by 5 grid of 64-bit lanes. -/
namespace SafeVote.Sig.KeccakSpec

abbrev Grid := Fin 5 → Fin 5 → BitVec 64

def view (s : Keccak.State) : Grid :=
  fun x y => (s.lane x.val y.val).toBitVec

theorem ofLanes_eq (f : Nat → Nat → UInt64) (x y : Fin 5) :
    view (Keccak.State.ofLanes f) x y = (f x.val y.val).toBitVec := by
  have indices (z : Fin 5) : z = 0 ∨ z = 1 ∨ z = 2 ∨ z = 3 ∨ z = 4 := by omega
  rcases indices x with rfl | rfl | rfl | rfl | rfl <;>
    rcases indices y with rfl | rfl | rfl | rfl | rfl <;> rfl

theorem empty_eq : view {} = fun _ _ => 0 := by
  funext x y
  exact ofLanes_eq (fun _ _ => 0) x y

end SafeVote.Sig.KeccakSpec
