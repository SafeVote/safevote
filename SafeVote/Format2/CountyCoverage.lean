import SafeVote.Format2.CountyElection

/-! Count the signed ballot reports by their positions in the final shuffle.
Each signed report supplies one audit ID per ciphertext row in its chunk. -/
namespace SafeVote.Format2

/-- The signed reports contain exactly as many ballots as each corresponding
    final ciphertext chunk, in the same order, starting at the given index. -/
theorem OpenRanges.Ranges.reportLengths {a code root keys stage layout headers ci start reports bodies}
    (checked : OpenRanges.Ranges a code root keys stage layout headers ci start reports bodies) :
    bodies.map (fun b => b.ballots.val.length) = (stage.chunks.toList.drop ci).map Array.size := by
  induction checked with
  | done ended =>
    simp [ended, List.drop_eq_nil_of_le]
  | @cons ci _ _ _ part _ _ located one _ ih =>
    obtain ⟨signed,_,rfl⟩ := one.report
    have rows : signed.rows = part := Option.some.inj (signed.located.symm.trans located)
    have cardinality := congrArg List.length signed.audited
    have head : signed.body.ballots.val.length = part.size := by simpa [rows] using cardinality
    have atIndex : stage.chunks.toList[ci]? = some part := by simpa using located
    obtain ⟨bound,eq⟩ := List.getElem?_eq_some_iff.mp atIndex
    rw [List.drop_eq_getElem_cons bound, eq, List.map_cons, List.map_cons, head, ih]

namespace CountyElection
open Profile

variable {pin code : Digest} {closed : TallyWire.Closed Definition.openPreviewCaps pin code}
  {log : TallyLog.Input} {width : Nat} {record : Export}

/-- Each authenticated report covers exactly the planned number of rows for
    its range, including the final partial range. -/
theorem Checked.reportLengths (ok : Checked closed log width record) :
    ok.opened.bodies.toList.map (fun b => b.ballots.val.length) =
      ok.stages.ranges.map CountyRanges.Range.length := by
  rw [← ok.stages.chunkLengths]
  simpa using ok.opened.checked.reportLengths

/-- The signed individual reports together cover the whole counted canvass. -/
theorem Checked.reportedBallots (ok : Checked closed log width record) :
    (ok.opened.bodies.toList.map (fun b => b.ballots.val.length)).sum =
      closed.verified.counted.length := by
  rw [ok.reportLengths, ←ok.stages.chunkLengths, ok.stages.rows]

end CountyElection
end SafeVote.Format2
