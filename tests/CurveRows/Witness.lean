import CurveRows.Base
import SafeVote.Format2.RollEvidence
import SafeVote.Format2.RollPrefix

/-! Connect the one-voter roll and the signed ballot to the checkpoint over
the six ceremony rows, lock, ballot header and affidavit, in wire order. -/
namespace CurveRows
open SafeVote SafeVote.Profile SafeVote.Format2

def witness (c : Context) (rows : List RollPrefix.Row) : IO Unit := do
  let [head, leaf] ← c.get "roll-head" | throw (IO.userError "missing one-voter roll")
  let [credential, _] ← c.get "ballot-evidence" | throw (IO.userError "missing voter credential")
  let (entry, raw) ← c.row "ballot-header"
  let header ← IO.ofExcept (BallotHeader.bind 1 c.code entry raw)
  let path : Roll.Path := ⟨head, leaf, 0, []⟩
  let _ ← IO.ofExcept (Roll.audit c.election.units c.rollHead head [leaf])
  let member ← IO.ofExcept (Roll.checkPath c.election.units c.rollHead path)
  let record := member.leaf
  unless member.head.size == 1 && record.handle == header.handle &&
      record.credentialId == header.credentialId && record.styleId == header.styleId &&
      record.unitId.val == "ward" && record.category.val == "voter" do
    throw (IO.userError "ballot does not match the sole registered voter")
  let some style := c.election.styles.find? (fun s => s.ballot.id == record.styleId)
    | throw (IO.userError "voter style absent from the locked definition")
  unless style.units.contains record.unitId.val do throw (IO.userError "unassigned voter unit")
  let _ ← IO.ofExcept (Credential.read c.election.policy.allowed c.auth.authorities
    record.credentialId credential)
  let changed := {record with regCommit := ContestProof.digest record.regCommit.val}.encode
  refused (Roll.checkPath c.election.units c.rollHead {path with leafBody := changed}) "roll.root"
  refused (Roll.checkPath c.election.units c.rollHead {path with index := 1}) "roll.range"

  let [note] ← c.get "checkpoint" | throw (IO.userError "missing signed checkpoint")
  let log ← IO.ofExcept (c.auth.trust.verify note)
  let entries := rows.map RollPrefix.Row.raw
  let (lockEntry, _) ← c.row "lock"
  let (affidavit, _) ← c.row "affidavit-commit"
  let lock := LogEntry.codec.encode lockEntry
  let ballotWire := LogEntry.codec.encode entry
  let oath := LogEntry.codec.encode affidavit
  unless rows.length == 9 && entries.drop 6 == [lock,ballotWire,oath] &&
      log.cosigners == [0] && log.checkpoint.size == rows.length &&
      Log.mth entries == log.checkpoint.root do
    throw (IO.userError "witnessed checkpoint differs from ordered election rows")
  let inclusion := Log.inclusionProof 7 (entries.map Log.leafHash)
  unless Log.verifyInclusion 7 log.checkpoint.size (Log.leafHash ballotWire) inclusion log.checkpoint.root do
    throw (IO.userError "signed ballot is missing from checkpoint position seven")
  if Log.verifyInclusion 7 log.checkpoint.size (Log.leafHash oath) inclusion log.checkpoint.root ||
      Log.mth (entries.take 7 ++ [oath,ballotWire]) == log.checkpoint.root ||
      Log.mth entries.dropLast == log.checkpoint.root then
    throw (IO.userError "changed ballot position or shortened log preserved its witness")
  let [(name,_)] := c.auth.trust.witnesses | throw (IO.userError "expected one witness")
  let wrong := {c.auth.trust with witnesses := [(name,c.auth.reviewer.key.pub)]}
  refused (wrong.verify note) "log.cosignature"

end CurveRows
