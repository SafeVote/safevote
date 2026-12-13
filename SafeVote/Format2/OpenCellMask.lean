import SafeVote.Format2.OpenDecrypt

/-! Relate the actual factors of one checked open cell to decryption with the
election exponent. The exponent is used only in the mathematical statement. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile

private def factorAt (index : Nat) (guardian : WriteInOpening.Guardian) : Nat :=
  ((guardian.2[index]?).map (fun f => num f.1)).getD 0

def cellMask (cell : OpenCellProduct.Cell) : Nat :=
  int4096.recombine cell.weights (cell.guardians.map (factorAt cell.index))

def CorrectMask (x : Nat) (cell : OpenCellProduct.Cell) : Prop :=
  ∀ pair, cell.row[cell.index]? = some pair → cellMask cell = power (num pair.1) x

theorem cell_value {x : Nat} {cell : OpenCellProduct.Cell} {m : Nat}
    (eq : OpenCellProduct.unmasked cell = power g m) (mask : CorrectMask x cell) :
    OpenCellProduct.unmasked cell = rowValue x cell.index cell.row.toList := by
  change mul (power (cellMask cell) (q-1)) _ = _
  cases h : cell.row[cell.index]? with
  | some pair =>
    simp only [rowValue,Array.getElem?_toList,h,Option.map_some,Option.getD_some]
    rw [mask pair h]
    rfl
  | none =>
    have pos := (member_iff.mp (member_power g_member m)).1
    simp [OpenCellProduct.unmasked,h,mul] at eq
    omega

private theorem recombine_powers (alpha : Nat) (w e : Nat → Nat) (ids : List Nat) :
    int4096.recombine (ids.map w) (ids.map fun i => power alpha (e i)) =
      power alpha ((ids.map fun i => w i * e i).sum) := by
  induction ids with
  | nil => exact (power_zero alpha).symm
  | cons i ids ih =>
    simp only [List.map_cons, Suite.recombine, List.sum_cons]
    change mul (power (power alpha (e i)) (w i)) _ = _
    rw [ih, power_power, Nat.mul_comm (e i), power_add]

/-- If each supplied factor is the ciphertext alpha raised to that guardian's
polynomial share, interpolation yields the mask for its constant coefficient.
The factors and their Lagrange weights use the same ordered guardian list. -/
theorem correctMask_of_shares {x : Nat} {rest : List Nat} {cell : OpenCellProduct.Cell}
    (weights : cell.weights = int4096.weights (WriteInOpening.indices cell.guardians))
    (distinct : (WriteInOpening.indices cell.guardians).Nodup)
    (degree : rest.length < cell.guardians.length)
    (inGroup : ∀ pair, cell.row[cell.index]? = some pair → member (num pair.1) = true)
    (shares : ∀ pair, cell.row[cell.index]? = some pair → ∀ guardian ∈ cell.guardians,
      ∃ f, guardian.2[cell.index]? = some f ∧
        num f.1 = power (num pair.1) (polynomial (x :: rest) guardian.1.toNat)) :
    CorrectMask x cell := by
  intro pair atCell
  let ids := WriteInOpening.indices cell.guardians
  have bounded : ∀ i ∈ ids, i < q := by
    intro i hi
    obtain ⟨guardian,_,rfl⟩ := List.mem_map.mp hi
    exact Nat.lt_trans guardian.1.toNat_lt (by change 2^64 < q; rw [q_value]; decide)
  have factors : cell.guardians.map (factorAt cell.index) =
      ids.map (fun i => power (num pair.1) (polynomial (x :: rest) i)) := by
    simp only [ids, WriteInOpening.indices, List.map_map]
    apply List.map_congr_left
    intro guardian hg
    obtain ⟨f,atFactor,value⟩ := shares pair atCell guardian hg
    simpa only [factorAt,atFactor,Option.map_some,Option.getD_some,Function.comp_apply] using value
  unfold cellMask
  rw [weights, factors]
  change int4096.recombine (ids.map (lagrange q ids)) _ = _
  rw [recombine_powers]
  apply power_congr (member_iff.mp (inGroup _ atCell)).2.2
  apply lagrange_interpolation one_lt_q q_inverse bounded distinct
  simpa only [ids,WriteInOpening.indices,List.length_map] using degree

end SafeVote.Format2.OpenDecrypt
