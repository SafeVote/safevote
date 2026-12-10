import SafeVote.Format2.DraftPresentation

/-! # Refresh a synthetic ballot from a second witnessed history

Both complete SVA1 packets are verified under the same pins. The later
account must still authorize this credential and the old log must be a
byte-for-byte prefix of the new one. This says nothing about wall time. -/
namespace SafeVote.Format2.DraftRefresh
open Profile

variable {pin code handle : Digest} {credential : Bytes} {x y : AdmissionWire.Input}
    {before : AdmissionReport.Checked .test pin code x false}
    {after : AdmissionReport.Checked .test pin code y false}

structure Extension (old : AuthenticatedDraft.Authorized before handle credential)
    (new : AuthenticatedDraft.Authorized after handle credential) : Prop where
  sameLock : x.rules.lock = y.rules.lock
  sameOrigin : before.timeline.checkpoint.checkpoint.origin = after.timeline.checkpoint.checkpoint.origin
  entries : y.rules.entries.take x.rules.entries.length = x.rules.entries

def compare (old : AuthenticatedDraft.Authorized before handle credential)
    (new : AuthenticatedDraft.Authorized after handle credential) :
    Check { output : Bytes // Extension old new ∧ DraftPresentation.render new = .ok output } := do
  if lock : x.rules.lock = y.rules.lock then
    if origin : before.timeline.checkpoint.checkpoint.origin =
        after.timeline.checkpoint.checkpoint.origin then
      if kept : LockedLog.rawPrefix x.rules.entries y.rules.entries = true then
        match shown : DraftPresentation.render new with
        | .error e => throw e
        | .ok output => return ⟨output, ⟨lock, origin, LockedLog.rawPrefix_ok kept⟩, shown⟩
  throw "log.consistency"

def refresh (old : AuthenticatedDraft.Authorized before handle credential) (evidence : Bytes) :
    Check Bytes := do
  let packet ← AdmissionWire.read evidence
  let verified ← AdmissionReport.verify .test pin code packet
  let new ← AuthenticatedDraft.authorize verified handle credential
  return (← compare old new).val

end SafeVote.Format2.DraftRefresh
