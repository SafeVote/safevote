import SafeVote.Format2.OpenCellProduct
import SafeVote.Format2.OpenTotalsColumns
import SafeVote.Format2.OpenRangePosition

namespace SafeVote.Format2.OpenColumnPosition

/-- Each declared mark column in a full-body opening has an actual UInt64
mark. The recount and the authenticated ciphertext check select that same mark. -/
theorem full_mark_at {a code root keys stage layout openings ballots}
    (v : OpenPlaintext.Verified a code root keys stage layout openings ballots)
    {k r i j : Nat} {b : BallotsRow.Body} {ballot : BallotsRow.Opened} {c : OpenPlaintext.Contest}
    (bodyAt : v.bodies[k]? = some b) (ballotAt : b.ballots.val[r]? = some ballot)
    (contestAt : layout[i]? = some c) (hj : j < c.markColumns) :
    ∃ m : UInt64, OpenTotals.reportedMark i ballot j = m.toNat ∧
      Nonempty (OpenPlaintext.MarkAt code root keys stage layout v.tables k r i j c m) := by
  obtain ⟨row⟩ := OpenPlaintext.row_at v.plaintext bodyAt ballotAt
  have width := congrArg (fun widths : List Nat => widths[i]?) row.markWidths
  simp only [List.getElem?_map, contestAt, Option.map_some] at width
  cases marksAt : ballot.marks.val[i]? with
  | none => simp [marksAt] at width
  | some marks =>
    simp only [marksAt, Option.map_some, Option.some.injEq] at width
    have present : j < marks.val.length := width ▸ hj
    have valueAt := List.getElem?_eq_getElem present
    refine ⟨marks.val[j], ?_, ⟨row.mark contestAt marksAt valueAt⟩⟩
    simp only [OpenTotals.reportedMark, marksAt, Option.bind_some, valueAt, Option.getD_some]

/-- The cell occupies this contest column in the actual final-stage row. Its
    weights follow the guardians selected from authenticated tables or detached factors. -/
def Located {a code root keys} (u : OpenTotals.UnitEvidence a code root keys)
    (k r i j : Nat) (cell : OpenCellProduct.Cell) : Prop :=
  cell.index = OpenPlaintext.offset OpenPlaintext.Contest.width u.opened.layout i + j ∧
  cell.weights = Profile.int4096.weights (WriteInOpening.indices cell.guardians) ∧
  match u with
  | .unit (stage := stage) (layout := layout) _ v =>
    ∃ rows chunks, stage.chunks[k]? = some rows ∧ rows[r]? = some cell.row ∧
      OpenPlaintext.selectChunks v.tables k rows.size = .ok chunks ∧
      OpenPlaintext.selectCells chunks r (OpenPlaintext.unitWidth layout) = .ok cell.guardians
  | .ranges (stage := stage) (layout := layout) _ v =>
    ∃ rows chunks, stage.chunks[k]? = some rows ∧ rows[r]? = some cell.row ∧
      OpenRanges.Factors stage k v.headers chunks ∧
      OpenPlaintext.selectCells chunks r (OpenPlaintext.unitWidth layout) = .ok cell.guardians

/-- Removing the verified guardian mask at this final-stage position yields
    the group encoding of the mark the recount reads from the signed ballot. -/
theorem locate {a code root keys} (u : OpenTotals.UnitEvidence a code root keys)
    {k r i j : Nat} {b : BallotsRow.Body} {ballot : BallotsRow.Opened} {c : OpenPlaintext.Contest}
    (bodyAt : u.opened.bodies[k]? = some b) (ballotAt : b.ballots.val[r]? = some ballot)
    (contestAt : u.opened.layout[i]? = some c) (hj : j < c.markColumns) :
    ∃ cell, Located u k r i j cell ∧
      OpenCellProduct.unmasked cell = Profile.power Profile.g (OpenTotals.reportedMark i ballot j) := by
  cases u with
  | unit ids v =>
    obtain ⟨m, value, ⟨e⟩⟩ := full_mark_at v bodyAt ballotAt contestAt hj
    exact ⟨OpenCellProduct.ofMark e,
      ⟨rfl, rfl, e.rows, e.chunks, e.chunkAt, e.rowAt, e.selectedChunk, e.selected⟩,
      value ▸ OpenCellProduct.ofMark_eq e⟩
  | @ranges stage layout openings reports ids v =>
    obtain ⟨_, range⟩ := v.range_at bodyAt
    obtain ⟨chunks, factors, checked⟩ := range.plaintext
    obtain ⟨rows, row, guardians, marks, m, chunkAt, rowAt, selected, marksAt, valueAt, ok⟩ :=
      OpenPlaintext.range_mark_at checked ballotAt contestAt hj
    let cell : OpenCellProduct.Cell := ⟨row, guardians,
      OpenPlaintext.offset OpenPlaintext.Contest.width layout i + j,
      Profile.int4096.weights (WriteInOpening.indices guardians)⟩
    refine ⟨cell, ⟨rfl, rfl, rows, chunks, chunkAt, rowAt, factors, selected⟩, ?_⟩
    simpa only [OpenTotals.reportedMark, marksAt, Option.bind_some, valueAt, Option.getD_some]
      using OpenCellProduct.unmasked_eq cell ok

end SafeVote.Format2.OpenColumnPosition
