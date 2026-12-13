import SafeVote.Format2.OpenDecrypt

/-! An authenticated sum aggregate counts each selected part exactly once
in every mark column. Opening that aggregate equals multiplying the opened
cells in the same order. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile OpenColumnProduct

def partValue (x j : Nat) (shape : ContestShape) (raw : Bytes) : Nat :=
  match SumAggregate.read shape raw with
  | .ok row => (row[j]?.map (clear x)).getD 1
  | .error _ => 1

private theorem fold_column {shape : ContestShape} (x j : Nat) (hj : j < shape.columns)
    {parts : List Bytes} {rows : List (List Cipher)}
    (mapped : parts.mapM (SumAggregate.read shape) = .ok rows) (acc : Cipher) :
    clear x ((rows.filterMap (·[j]?)).foldl Cipher.times acc) =
      mul (clear x acc) (product (partValue x j shape) parts) := by
  induction parts generalizing rows acc with
  | nil =>
    cases mapped
    exact (mul_one (clear_lt x acc)).symm
  | cons raw rest ih =>
    rw [List.mapM_cons] at mapped
    obtain ⟨row, read, remaining⟩ := Checked.bind_ok.mp mapped
    obtain ⟨tail, tailRead, final⟩ := Checked.bind_ok.mp remaining
    cases final
    have bound : j < row.length := (SumAggregate.read_ok read).1.symm ▸ hj
    have cell := List.getElem?_eq_getElem bound
    rw [List.filterMap_cons_some (f := (·[j]?)) cell, List.foldl_cons, ih tailRead,
      clear_times, mul_assoc]
    simp [product, partValue, read, cell]

theorem aggregate_product {shape : ContestShape} {parts : List Bytes} {columns : List Cipher}
    (ok : SumAggregate.aggregate shape parts = .ok columns) {j : Nat} (hj : j < shape.columns)
    (x : Nat) : ∃ ct, columns[j]? = some ct ∧
      clear x ct = product (partValue x j shape) parts := by
  obtain ⟨_, _, rows, mapped, _, indices⟩ := SumAggregate.aggregate_ok ok
  refine ⟨_, (indices j hj).2, ?_⟩
  change clear x ((rows.filterMap (·[j]?)).foldl Cipher.times ⟨1,1⟩) = _
  rw [fold_column x j hj mapped, clear_one]
  apply one_mul
  cases parts with
  | nil => exact one_lt_p
  | cons => exact mul_lt ..

end SafeVote.Format2.OpenDecrypt
