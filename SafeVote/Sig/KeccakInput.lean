import SafeVote.Sig.KeccakAbsorb
import SafeVote.Sig.KeccakPadding
import SafeVote.Sig.KeccakLane
import SafeVote.Sig.KeccakRound

/-! The absorbing phase of the SHAKE sponge, on the FIPS 202 lane grid. -/
namespace SafeVote.Sig.KeccakSpec

/-- XOR the input into the rate lanes, in increasing lane order, then permute. -/
def absorbBlock (P : ByteArray) (r : Nat) (g : Grid) (i : Nat) : Grid :=
  permute fun x y =>
    let lane := x.val + 5*y.val
    if lane < r/8 then g x y ^^^ readLane P (i*r + 8*lane) else g x y

def absorb (r : Nat) (M : ByteArray) : Grid :=
  let P := M ++ padding r M.size
  (List.range (P.size / r)).foldl (absorbBlock P r) (fun _ _ => 0)

private theorem block_view (P : ByteArray) (r : Nat) (s : Keccak.State) (i : Nat)
    (hr : r = 136 ∨ r = 168) (hi : i < P.size/r) :
    view (machineBlock P r s i) = absorbBlock P r (view s) i := by
  rw [machineBlock, permute_eq, absorbBlock]
  congr 1
  funext x y
  rw [ofLanes_eq]
  have guard : 8*(x.val + 5*y.val) < r ↔ x.val + 5*y.val < r/8 := by
    rcases hr with rfl | rfl <;> omega
  by_cases active : x.val + 5*y.val < r/8
  · have laneEnd : 8*(x.val + 5*y.val) + 8 ≤ r := by rcases hr with rfl | rfl <;> omega
    have blockEnd := Nat.le_trans (Nat.mul_le_mul_right r hi) (Nat.div_mul_le_self P.size r)
    rw [Nat.succ_mul] at blockEnd
    simp only [ite_eq_left (guard.mpr active), ite_eq_left active, UInt64.toBitVec_xor]
    rw [lane_eq _ _ (by omega)]
    rfl
  · simp only [ite_eq_right (fun h => active (guard.mp h)), ite_eq_right active, view]

private theorem blocks_view (P : ByteArray) (r : Nat) (hr : r = 136 ∨ r = 168)
    (n : Nat) (hn : n ≤ P.size/r) :
    view ((List.range n).foldl (machineBlock P r) {}) =
      (List.range n).foldl (absorbBlock P r) (fun _ _ => 0) := by
  induction n with
  | zero => exact empty_eq
  | succ n ih =>
    simp only [List.range_succ, List.foldl_append, List.foldl_cons, List.foldl_nil]
    rw [block_view _ _ _ _ hr hn, ih (by omega)]

theorem absorb_view (c r : Nat) (M : ByteArray) (hc : (1600-c)/8 = r) (hr : r = 136 ∨ r = 168) :
    view (Keccak.absorb c 0x1F M).S = absorb r M := by
  rw [absorb_eq, hc]
  dsimp only
  rw [pad_eq r M.size (by omega)]
  exact blocks_view _ r hr _ (Nat.le_refl _)

end SafeVote.Sig.KeccakSpec
