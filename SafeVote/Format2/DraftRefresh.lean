import SafeVote.Format2.DraftPresentation

/-! # Refresh a synthetic ballot from a second witnessed history

Both complete SVA1 packets are verified under the same pins. The later
account must authorize the same handle. Ordinary refresh retains its
credential. An explicit reissue check requires a new credential and a
strict extension. Neither operation establishes wall-clock freshness. -/
namespace SafeVote.Format2.DraftRefresh
open Profile

variable {pin code handle : Digest} {credential replacement : Bytes} {x y : AdmissionWire.Input}
    {before : AdmissionReport.Checked .test pin code x false}
    {after : AdmissionReport.Checked .test pin code y false}

structure Extension (old : AuthenticatedDraft.Authorized before handle credential)
    (new : AuthenticatedDraft.Authorized after handle replacement) : Prop where
  sameLock : x.rules.lock = y.rules.lock
  sameOrigin : before.timeline.checkpoint.checkpoint.origin = after.timeline.checkpoint.checkpoint.origin
  entries : y.rules.entries.take x.rules.entries.length = x.rules.entries

private def compareViews (old : AuthenticatedDraft.Authorized before handle credential)
    (new : AuthenticatedDraft.Authorized after handle replacement) :
    Check { output : Bytes // Extension old new ∧ DraftPresentation.render new = .ok output } := do
  if lock : x.rules.lock = y.rules.lock then
    if origin : before.timeline.checkpoint.checkpoint.origin =
        after.timeline.checkpoint.checkpoint.origin then
      if kept : LockedLog.rawPrefix x.rules.entries y.rules.entries = true then
        match shown : DraftPresentation.render new with
        | .error e => throw e
        | .ok output => return ⟨output, ⟨lock, origin, LockedLog.rawPrefix_ok kept⟩, shown⟩
  throw "log.consistency"

def compare (old : AuthenticatedDraft.Authorized before handle credential)
    (new : AuthenticatedDraft.Authorized after handle credential) :=
  compareViews old new

def refresh (old : AuthenticatedDraft.Authorized before handle credential) (evidence : Bytes) :
    Check Bytes := do
  let packet ← AdmissionWire.read evidence
  let verified ← AdmissionReport.verify .test pin code packet
  let new ← AuthenticatedDraft.authorize verified handle credential
  return (← compare old new).val

/-- Only a second authorization of this handle, under a different
    credential in a strictly longer witnessed history, can establish
    replacement. No marks, seed or pending review are transferred. -/
def replacementView (old : AuthenticatedDraft.Authorized before handle credential)
    (new : AuthenticatedDraft.Authorized after handle replacement) :
    Check { output : Bytes // Extension old new ∧
      x.rules.entries.length < y.rules.entries.length ∧
      old.old.current.id ≠ new.old.current.id ∧ DraftPresentation.render new = .ok output } := do
  let view ← compareViews old new
  if changed : old.old.current.id ≠ new.old.current.id then
    if longer : x.rules.entries.length < y.rules.entries.length then
      return ⟨view.val, view.property.1, longer, changed, view.property.2⟩
    throw "log.consistency"
  throw "ballot.credential"

def checkReissue (old : AuthenticatedDraft.Authorized before handle credential)
    (evidence replacement : Bytes) : Check Bytes := do
  require (replacement.size ≤ headerLimit) "limits.exceeded"
  let packet ← AdmissionWire.read evidence
  let verified ← AdmissionReport.verify .test pin code packet
  let new ← AuthenticatedDraft.authorize verified handle replacement
  return (← replacementView old new).val

end SafeVote.Format2.DraftRefresh
