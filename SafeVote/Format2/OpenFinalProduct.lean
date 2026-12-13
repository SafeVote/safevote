import SafeVote.Format2.OpenCellMask
import SafeVote.Format2.OpenStageShape
import SafeVote.Format2.OpenProductLists

/-! Compare the signed opening with the final shuffled rows in chunk order.
Both opening transports must match every row, including duplicate ballots. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile OpenTotals OpenColumnPosition OpenColumnProduct

variable {a code root keys} {u : UnitEvidence a code root keys}

def stageRows (unit : UnitEvidence a code root keys) : ShuffleOpening.Rows :=
  (finalStage unit).chunks.toList.flatMap fun chunk => chunk.toList.map Array.toList

def Masks (x : Nat) (unit : UnitEvidence a code root keys) : Prop :=
  ∀ k r i j cell, Located unit k r i j cell → CorrectMask x cell

private theorem located_row {k r i j cell} (h : Located u k r i j cell) :
    ∃ rows, (finalStage u).chunks[k]? = some rows ∧ rows[r]? = some cell.row := by
  cases u <;> obtain ⟨_,_,rows,_,atChunk,atRow,_⟩ := h <;> exact ⟨rows,atChunk,atRow⟩

private theorem at_left {α β : Type} {P : Nat → α → β → Prop} {xs ys}
    (pairs : AtEach P 0 xs ys) {i y} (hy : ys[i]? = some y) :
    ∃ x, xs[i]? = some x ∧ P i x y := by
  have hi : i < xs.length := by
    rw [atEach_length pairs]
    exact (List.getElem?_eq_some_iff.mp hy).choose
  have hx := List.getElem?_eq_getElem hi
  exact ⟨_,hx,by simpa only [Nat.zero_add] using atEach_get pairs hx hy⟩

theorem final_rows {x i j chunks} (linked : AtEach (ChunkAt u i j) 0 u.opened.bodies.toList chunks)
    (masks : Masks x u) :
    product (product OpenCellProduct.unmasked) chunks =
      rowProduct x (OpenPlaintext.offset OpenPlaintext.Contest.width u.opened.layout i + j)
        (stageRows u) := by
  unfold rowProduct stageRows
  rw [product_flatMap]
  apply product_at
  · simpa only [Array.length_toList,stage_size] using (atEach_length linked).symm
  intro k cells rows hc hr
  obtain ⟨body,hb,paired⟩ := at_left linked hc
  rw [Array.getElem?_toList] at hr hb
  have size := chunk_size u hr hb
  apply product_at
  · simpa only [List.length_map,Array.length_toList,size] using (atEach_length paired).symm
  intro r cell row hcell hrow
  obtain ⟨_,_,located,eq⟩ := at_left paired hcell
  obtain ⟨chunk,atChunk,atRow⟩ := located_row located
  cases Option.some.inj (atChunk.symm.trans hr)
  simp only [List.getElem?_map,Array.getElem?_toList,atRow,Option.map_some,Option.some.injEq] at hrow
  rw [cell_value eq (masks _ _ _ _ _ located), located.1, hrow]

end SafeVote.Format2.OpenDecrypt
