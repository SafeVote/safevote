import SafeVote.Format2.OpenPlaintext

/-! Removing the guardian mask from each checked cell of a final mix stage
expresses the product for an open column without using its reported marks.
These equalities use the verifier's equations, including for a nonempty column. -/
namespace SafeVote.Format2.OpenCellProduct
open Profile

/-- Public operands of the final-stage opening at one row and column. -/
structure Cell where
  row : WriteInOpening.Row
  guardians : List WriteInOpening.Guardian
  index : Nat
  weights : List Nat

/-- Invert the reconstructed mask and multiply by the ciphertext beta.
The zero defaults are unreachable for every checked cell. -/
def unmasked (cell : Cell) : Nat :=
  let factors := cell.guardians.map fun guardian =>
    ((guardian.2[cell.index]?).map (fun f => num f.1)).getD 0
  let beta := (cell.row[cell.index]?.map (fun ct => num ct.2)).getD 0
  mul (power (int4096.recombine cell.weights factors) (q - 1)) beta

theorem unmasked_eq (cell : Cell) {scope keys bound mark}
    (ok : OpenPlaintext.checkMark scope keys cell.weights cell.row cell.guardians
      cell.index bound mark = .ok ()) : unmasked cell = power g mark.toNat := by
  obtain ⟨_, mask, beta, checked, eq⟩ := OpenPlaintext.checkMark_ok ok
  obtain ⟨a, b, ds, atCell, _, _, size, hm, hb, factors⟩ := WriteInOpening.checkedMask_cell checked
  have exactFactors : cell.guardians.map (fun guardian =>
      ((guardian.2[cell.index]?).map (fun f => num f.1)).getD 0) = ds := by
    apply List.ext_getElem (by simp [size])
    intro i lhs rhs
    have hi : i < cell.guardians.length := size ▸ rhs
    obtain ⟨_, f, _, atFactor, _, _, atValue⟩ :=
      factors i cell.guardians[i] (List.getElem?_eq_getElem hi)
    simpa only [List.getElem_map, atFactor, Option.map_some, Option.getD_some,
      List.getElem?_eq_getElem rhs, Option.some.injEq] using atValue.symm
  have good : ∀ d ∈ ds, member d = true := by
    intro d hd
    obtain ⟨i, h, rfl⟩ := List.mem_iff_getElem.mp hd
    have hi : i < cell.guardians.length := size ▸ h
    obtain ⟨_, f, _, _, valid, _, atValue⟩ :=
      factors i cell.guardians[i] (List.getElem?_eq_getElem hi)
    rw [List.getElem?_eq_getElem h, Option.some.injEq] at atValue
    rw [atValue]
    exact (Bool.and_eq_true_iff.mp valid).2
  have memberMask := int4096_laws.member_recombine cell.weights good
  rw [hm, hb] at eq
  simp only [unmasked, atCell, Option.map_some, Option.getD_some, exactFactors]
  rw [← eq, ← mul_assoc, power_succ, Nat.sub_add_cancel q_pos,
    (member_iff.mp memberMask).2.2, one_mul (power_lt ..)]

/-- The operands supplied by the authenticated full-body opening: guardian
indices are taken in the exact order in which their signed factors appear. -/
def ofMark {code root keys s layout tables k r i j c m}
    (e : OpenPlaintext.MarkAt code root keys s layout tables k r i j c m) : Cell :=
  ⟨e.row, e.guardians, OpenPlaintext.offset OpenPlaintext.Contest.width layout i + j,
    int4096.weights (WriteInOpening.indices e.guardians)⟩

theorem ofMark_eq {code root keys s layout tables k r i j c m}
    (e : OpenPlaintext.MarkAt code root keys s layout tables k r i j c m) :
    unmasked (ofMark e) = power g m.toNat := by
  apply unmasked_eq
  simpa only [ofMark, e.guardian_order, OpenPlaintext.quorumWeights] using e.checked

/-- An ordered selection from one contest column, including cells from different
chunks, scopes, and guardian quorums. Each premise is an actual mark check. -/
theorem product_eq (cells : List (Cell × UInt64))
    (checked : ∀ p ∈ cells, ∃ scope keys bound,
      OpenPlaintext.checkMark scope keys p.1.weights p.1.row p.1.guardians
        p.1.index bound p.2 = .ok ()) :
    (cells.map (fun p => unmasked p.1)).foldr mul 1 =
      power g ((cells.map (fun p => p.2.toNat)).sum) := by
  induction cells with
  | nil => simp [power_zero]
  | cons p ps ih =>
    obtain ⟨scope, keys, bound, ok⟩ := checked p (by simp)
    have rest := ih (fun x hx => checked x (List.mem_cons_of_mem _ hx))
    simp only [List.map_cons, List.foldr_cons, List.sum_cons, unmasked_eq p.1 ok, rest, power_add]

end SafeVote.Format2.OpenCellProduct
