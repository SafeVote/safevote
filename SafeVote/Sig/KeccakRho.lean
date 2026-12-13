import SafeVote.Sig.KeccakState

/-! The rho rotation on 64-bit lanes, specified by Algorithm 2 of FIPS 202. -/
namespace SafeVote.Sig.KeccakSpec

/-- Coordinates visited by successive steps of the 24-lane walk. -/
private def visit : Nat → Nat × Nat
  | 0 => (1, 0)
  | t + 1 =>
    let (x, y) := visit t
    (y, (2*x + 3*y) % 5)

/-- The origin is fixed. Each visited lane rotates by its triangular step count. -/
private def rotation (x y : Fin 5) : Nat :=
  match (List.range 24).find? (fun t => visit t == (x.val, y.val)) with
  | some t => (t+1)*(t+2)/2
  | none => 0

def rho (g : Grid) : Grid :=
  fun x y => (g x y).rotateLeft (rotation x y)

private theorem offsets_eq : ∀ x y : Fin 5, Keccak.offsets x.val y.val = rotation x y := by
  decide +kernel

private theorem shiftIndex (k : Nat) (h : k < 64) :
    (k.toUInt64.toBitVec % (64 : BitVec 64)).toNat = k := by
  rw [BitVec.toNat_umod, UInt64.toNat_toBitVec]
  change k % 2^64 % 64 = k
  rw [Nat.mod_eq_of_lt (by omega : k < 2^64), Nat.mod_eq_of_lt h]

private theorem rot_eq (w : UInt64) (n : Nat) :
    (Keccak.rot w n).toBitVec = w.toBitVec.rotateLeft n := by
  have bound : n % 64 < 64 := Nat.mod_lt _ (by decide)
  by_cases zero : n % 64 = 0
  · simp [Keccak.rot, BitVec.rotateLeft, BitVec.rotateLeftAux, zero, BitVec.ushiftRight_eq_zero]
  · simp only [Keccak.rot, beq_iff_eq, zero, ↓reduceIte, UInt64.toBitVec_or,
      UInt64.toBitVec_shiftLeft, UInt64.toBitVec_shiftRight, BitVec.shiftLeft_eq',
      BitVec.ushiftRight_eq', BitVec.rotateLeft, BitVec.rotateLeftAux]
    rw [shiftIndex _ bound, shiftIndex _ (by omega)]

theorem rho_eq (s : Keccak.State) : view (Keccak.ρ s) = rho (view s) := by
  funext x y
  rw [Keccak.ρ, ofLanes_eq, rot_eq, offsets_eq]
  rfl

end SafeVote.Sig.KeccakSpec
