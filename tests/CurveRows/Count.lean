import CurveRows.Base
import SafeVote.Format2.CountRow

namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

def count (c : Context) : IO Unit := do
  let (entry,body) ← c.row "count-row"
  let signed ← IO.ofExcept (CountRow.verify c.auth 1 c.code entry body)
  refused (CountRow.verify c.auth 1 c.other entry body) "row.id"
  let otherId := ContestProof.digest (CountRow.signingInput 1 c.other signed.body)
  refused (CountRow.verify c.auth 1 c.other {entry with id := otherId} body) "row.signature"
  let i := body.size - 1
  let damaged := body.set! i (body[i]! ^^^ 1)
  refused (CountRow.verify c.auth 1 c.code {entry with bodyDigest := ContestProof.digest damaged}
    damaged) "row.signature"

  let election := c.election
  let [contest] := election.contests | throw (IO.userError "expected one contest")
  unless contest.shape.id == signed.body.contestId && contest.shape.id.val == "city" &&
      contest.shape.columns == 2 && contest.tally == .sum && signed.body.groups.isEmpty do
    throw (IO.userError "expected the two-column city sum with no groups")
  let _ ← IO.ofExcept (SumGroups.verify election.units election.policy.minimumGroupSize []
    (signed.body.groups.map (·.group)))
  pure ()

end CurveRows
