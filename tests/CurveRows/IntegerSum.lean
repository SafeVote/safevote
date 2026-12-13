import CurveRows.Closes
import SafeVote.Format2.Tally

/-! Recount the sole ballot selected by verifyCloses. The integer admission
audit has checked the header and encrypted part against the signed snapshot. -/
namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

def verifyIntegerSum (c : Context) (selection : ClosedSelection) (count : CountRow.Body) :
    IO (Check Unit) := do
  let [_,_,_,joint,x,y,_] ← c.get "context" | throw (IO.userError "missing ceremony keys")
  let [_,part] ← c.get "ballot-evidence" | throw (IO.userError "missing ballot evidence")
  let (entry,_) ← c.row "ballot-header"
  return do
    require (!c.curve) "class.unsupported"
    let keys ← ElectionContext.Keys.read c.auth.guardians.length.toUInt64 joint [x,y]
    let [contest] := c.election.contests | throw "tally.rows"
    require (contest.tally == .sum && count.contestId == contest.shape.id) "tally.rows"
    require (selection.ballot.tracker == entry.id.val) "tally.group"
    let inputs : List SumInput.Contribution := [⟨selection.ballot,selection.cell,part⟩]
    let _ ← SumGroups.verify c.election.units c.election.policy.minimumGroupSize
      [selection.cell] (count.groups.map (·.group))
    let products ← count.groups.mapM fun g =>
      SumAggregate.aggregate contest.shape (SumInput.parts inputs g.group)
    let _ ← Tally.groups ⟨c.code,selection.root,keys,c.auth.threshold.toNat⟩
      contest.shape 0 count.groups products
    return ()

end CurveRows
