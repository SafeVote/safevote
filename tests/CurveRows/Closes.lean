import CurveRows.Base
import SafeVote.Format2.Canvass
import SafeVote.Format2.Close
import SafeVote.Format2.RollEvidence
import SafeVote.Format2.RollPrefix
import SafeVote.Format2.SignedBallot
import SafeVote.Format2.SumGroups

/-! Extend the witnessed nine-entry admission fixture through both signed closes.
The connected count uses the canvass root and the reporting cell of the selected voter. -/
namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

structure ClosedSelection where
  root : Digest
  ballot : Canvass.Ballot
  cell : SumGroups.Cell

private def closeAt (c : Context) (entries : List Bytes) (atIndex : Nat) (kind : String) :
    IO Digest := do
  let [wire, body] ← c.get ("connected-" ++ kind ++ "-close")
    | throw (IO.userError s!"missing {kind} close")
  unless entries[atIndex]? == some wire do throw (IO.userError s!"misplaced {kind} close")
  let entry ← IO.ofExcept (LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ wire)
  let prior := entries.take atIndex
  let verify := Close.verify c.auth 1 c.code kind
  let checked ← IO.ofExcept (verify prior entry body)
  unless checked.fingerprints.isEmpty do throw (IO.userError "unexpected fixture fingerprint")
  refused (verify prior.reverse entry body) "close.root"
  return checked.body.root

def verifyCloses (c : Context) (rows : List RollPrefix.Row) : IO ClosedSelection := do
  let entries := rows.map RollPrefix.Row.raw
  let ceremony ← c.get "ceremony-entries"
  let (lock, _) ← c.row "lock"
  let (entry, raw) ← c.row "ballot-header"
  let (affidavit, _) ← c.row "affidavit-commit"
  let admission := ceremony ++ [lock, entry, affidavit].map LogEntry.codec.encode
  unless ceremony.length == 6 && entries.length == 12 && entries.take 9 == admission &&
      rows.all (·.replacement.isNone) do
    throw (IO.userError "history differs from the witnessed admission and three-row suffix")
  let some countWire := entries[11]? | throw (IO.userError "missing count row")
  let count ← IO.ofExcept (LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ countWire)
  unless count.rowType.val == "count-row" do throw (IO.userError "expected count after canvass")
  let _ ← closeAt c entries 9 "voting"
  let root ← closeAt c entries 10 "canvass"

  let [head, leaf] ← c.get "roll-head" | throw (IO.userError "missing one-voter roll")
  let member ← IO.ofExcept (Roll.checkPath c.election.units c.rollHead ⟨head, leaf, 0, []⟩)
  let voter := member.leaf
  let header ← IO.ofExcept (BallotHeader.bind 1 c.code entry raw)
  let [credential, _] ← c.get "ballot-evidence" | throw (IO.userError "missing ballot evidence")
  let key ← IO.ofExcept (Credential.read c.election.policy.allowed c.auth.authorities
    voter.credentialId credential)
  unless member.head.size == 1 && voter.handle == header.handle &&
      voter.credentialId == header.credentialId && voter.styleId == header.styleId &&
      header.state == 0 && header.revision == 1 && SignedBallot.signatureAt 1 c.code key header do
    throw (IO.userError "first ballot does not match its registered signing credential")
  let cast : Canvass.Ballot := ⟨header.handle.val, entry.id.val, 7⟩
  let eligible := Canvass.eligible (c.election.policy.acceptance == .reviewed) [] (fun _ => none)
  let [selected] := Canvass.select [voter.handle.val] eligible [cast]
    | throw (IO.userError "the signed first ballot was not selected")
  unless selected == cast do throw (IO.userError "unexpected tracker or position")
  return ⟨root, selected, ⟨voter.unitId, voter.category⟩⟩

end CurveRows
