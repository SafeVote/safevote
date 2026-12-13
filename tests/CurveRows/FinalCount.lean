import CurveRows.Closes
import CurveRows.IntegerSum
import SafeVote.Format2.CurveSum
import SafeVote.Format2.TallyLog

/-! Replay the signed sum after both closes. The count fixes the totals
and proofs. The admitted ballot supplies the ciphertexts independently. -/
namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

private def detached (c : Context) (label : String) : IO TallyLog.Row := do
  let [entry,body] ← c.get label | throw (IO.userError s!"missing {label}")
  return ⟨entry,body⟩

private def anchor (c : Context) (rows : List RollPrefix.Row) (count : TallyLog.Row) :
    IO ClosedSelection := do
  let [first] ← c.get "checkpoint" | throw (IO.userError "missing admission checkpoint")
  let [last] ← c.get "final-checkpoint" | throw (IO.userError "missing count checkpoint")
  let [head,leaf] ← c.get "roll-head" | throw (IO.userError "missing roll")
  let [credential,part] ← c.get "ballot-evidence" | throw (IO.userError "missing ballot")
  let (_,header) ← c.row "ballot-header"
  let (_,body) ← c.row "lock"
  let admitted : Audit.Input := ⟨rows,← c.get "ceremony-bodies",first,body,head,
    [(leaf,credential)],[⟨header,credential,[part]⟩]⟩
  if !c.curve then
    let defBytes :: _ ← c.get "context" | throw (IO.userError "missing definition")
    let d ← IO.ofExcept (Definition.read Definition.profileCaps .test c.pin defBytes)
    let _ ← IO.ofExcept (Audit.verify d c.code admitted)
  let base : Lifecycle.Input := ⟨admitted,[]⟩
  let voting ← detached c "connected-voting-close"
  let canvass ← detached c "connected-canvass-close"
  let suffix : TallyLog.Input := ⟨last,[voting,canvass,count]⟩
  let check := TallyLog.anchorWith c.auth.trust base
  let verified ← IO.ofExcept (check suffix)
  refused (check {suffix with note := first}) "log.root"
  let before ← IO.ofExcept (c.auth.trust.verify first)
  let after := verified.log.checkpoint
  let path := Log.consistencyProof rows.length ((suffix.entries base).map Log.leafHash)
  unless Log.verifyConsistency before.checkpoint.size after.size before.checkpoint.root after.root path do
    throw (IO.userError "count checkpoint did not extend admission")
  verifyCloses c (suffix.fullRows base)

private def signedSum (c : Context) (ceremony : CurveCeremony.Result) (selection : ClosedSelection)
    (r : TallyLog.Row) : IO (Check Unit) := do
  let entry ← IO.ofExcept (LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ r.raw)
  if !c.curve then
    let signed ← IO.ofExcept (CountRow.verify c.auth 1 c.code entry r.body)
    unless signed.body.fingerprints.isEmpty do throw (IO.userError "unexpected count fingerprint")
    return ← verifyIntegerSum c selection signed.body
  let defBytes :: _ ← c.get "context" | throw (IO.userError "missing definition")
  let d ← IO.ofExcept (Definition.readCurveDraft c.pin defBytes)
  let (ballotEntry,headerBytes) ← c.row "ballot-header"
  let header ← IO.ofExcept (BallotHeader.bind 1 c.code ballotEntry headerBytes)
  unless ballotEntry.id.val == selection.ballot.tracker do throw (IO.userError "unselected ballot")
  let [_,part] ← c.get "ballot-evidence" | throw (IO.userError "missing part")
  let accepted ← IO.ofExcept (CountRow.verify d.election.authorities 1 c.code entry r.body)
  unless accepted.body.fingerprints.isEmpty do throw (IO.userError "unexpected count fingerprint")
  let counted : CurveSum.Ballot := ⟨selection.cell,header,part⟩
  return (CurveSum.verify d ceremony c.code selection.root [counted] accepted).map fun _ => ()

def finalCount (c other : Context) (ceremony : CurveCeremony.Result)
    (rows : List RollPrefix.Row) : IO Unit := do
  let count ← detached c "sum-count"
  let selection ← anchor c rows count
  let check := signedSum c ceremony selection
  IO.ofExcept (← check count)
  let entry ← IO.ofExcept (LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ count.raw)
  let b ← IO.ofExcept (CountRow.bind 1 c.code entry count.body)
  let [group] := b.groups | throw (IO.userError "expected a single reporting group")
  unless group.group.ballots == 1 && group.totals == [1,0] && group.shares.length == 2 do
    throw (IO.userError "unexpected totals or quorum")
  for (label,why) in [("sum-count-wrong-total","tally.combine"),
      ("sum-count-damaged-proof","proof.share"),("sum-count-missing-guardian","tally.quorum")] do
    refused (← check (← detached c label)) why
  let foreign ← detached other "sum-count"
  let e ← IO.ofExcept (LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ foreign.raw)
  let original ← IO.ofExcept (CountRow.bind 1 other.code e foreign.body)
  let verify := CountRow.verify c.auth 1 c.code
  refused (verify e foreign.body) "row.id"
  let rebound := ContestProof.digest (CountRow.signingInput 1 c.code original)
  refused (verify {e with id := rebound} foreign.body) "row.signature"

end CurveRows
