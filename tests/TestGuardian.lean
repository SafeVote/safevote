import SafeVote.Format2.TestGuardian
import SafeVote.Format2.SumAggregate
import SafeVote.Format2.Definition

/-! Compare every synthetic factor and response with the independently
    signed count row. Rebuild the aggregate from the two selected parts. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b, h⟩
  throw (IO.userError "invalid digest")

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/tally.txt"
  let fields ← lines.mapM fun line => do
    let some bytes := Log.readBase64 line.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  unless fields.size == 143 do throw (IO.userError "bad tally fixture")
  let d ← unwrap (Definition.read {Definition.profileCaps with roll := 3} .test (← digest fields[1]!) fields[0]!)
  let code ← digest fields[2]!
  let entry ← unwrap (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ fields[103]!)
  let row ← unwrap (CountRow.verify d.election.authorities 1 code entry fields[104]!)
  let [group] := row.body.groups | throw (IO.userError "expected one group")
  let shape : ContestShape := ⟨row.body.contestId, 2, 1, 1, false, 0⟩
  let keys ← unwrap (ElectionContext.Keys.read 2 (point (power g 7))
    [point (power g 10), point (power g 13)])
  let columns ← unwrap (SumAggregate.aggregate shape [fields[26]!,fields[36]!])
  -- Entries 9–19, then the voting close. The canvass close itself is excluded.
  let root ← digest (Log.mth ((fields.extract 9 20).toList ++ [fields[38]!]))
  let shares ← unwrap (TestGuardian.produce code root shape 0 keys columns)
  unless shares == group.shares do throw (IO.userError "guardian bytes differ from signed row")
  let verify := SumShares.verify code root shape 0 keys 2 group.group.ballots columns group.totals
  let _ ← unwrap (verify shares)
  let other ← unwrap (TestGuardian.produce code root shape 0 keys columns 200)
  unless SumShares.factors other == SumShares.factors shares && other != shares do
    throw (IO.userError "changing the witness changed the opening or repeated the proof")
  let _ ← unwrap (verify other)
  let moved ← unwrap (TestGuardian.produce code root shape 1 keys columns)
  refused (verify moved) "proof.share"
  let wrong ← unwrap (ElectionContext.Keys.read 2 keys.jointBytes keys.shareBytes.reverse)
  refused (TestGuardian.produce code root shape 0 wrong columns) "ceremony.incomplete"
  refused (TestGuardian.produce code root shape 0 keys columns.tail) "tally.group"
  refused (TestGuardian.produce code root shape (2^64) keys columns) "tally.group"
  refused (TestGuardian.produce code root shape 0 keys [⟨0,1⟩,⟨1,1⟩]) "suite.element"
  refused (TestGuardian.produce code root shape 0 keys columns q) "invalid-randomness"
  IO.println "Synthetic two-guardian openings match the signed tally and pass the public verifier."
