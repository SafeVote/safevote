import SafeVote.Format2.MixReports
import SafeVote.Format2.FileExport

/-! Witnessed publication of the events file from the same closed election,
detached shuffle stages, guardian openings, ballot reports and counts. -/
namespace SafeVote.Format2.MixExport
open Profile

variable {pin code : Digest} {x : MixReports.Input} {log : TallyLog.Input}

/-- Render the events through the supplied witnessed checkpoint. The final LF
is part of the file that an election official signs and a reviewer receives. -/
def renderAnchored (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (anchored : TallyLog.Anchored closed.verified log) : Check Bytes := do
  let text ← RecordExport.eventsAt pin code anchored
  return text.toUTF8.push 10

structure VerifiedAnchored (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (anchored : TallyLog.Anchored closed.verified log) (file entry body placement : Bytes) where
  reproduced : renderAnchored closed anchored = .ok file
  signed : FileExport.verifyRow .events closed.definition.election.authorities code
    file entry body = .ok ()
  located : ResultsExportWitness.Located closed.definition.election.authorities.trust
    anchored.log.checkpoint entry placement

/-- Compare the file bytes, authenticate their export row, and verify its later
placement relative to the witnessed checkpoint used to render those bytes. -/
def verifyAnchored (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (anchored : TallyLog.Anchored closed.verified log) (file entry body placement : Bytes) :
    Check (VerifiedAnchored closed anchored file entry body placement) := do
  require (entry.size ≤ Log.maxEntryBytes && body.size ≤ headerLimit) "row.oversize"
  match rendered : renderAnchored closed anchored with
  | .error why => throw why
  | .ok content =>
    if equal : content = file then
      match signed : FileExport.verifyRow .events closed.definition.election.authorities code
          file entry body with
      | .error why => throw why
      | .ok () =>
        let located ← ResultsExportWitness.verify closed.definition.election.authorities.trust
          anchored.log.checkpoint entry placement
        return ⟨equal ▸ rendered,signed,located⟩
    else throw "export.mismatch"

/-- The decoded export ID differs from each decoded ID in the witnessed
    prefix. The entries being compared need not have the same type or body. -/
def Fresh (prior : List Bytes) (entry : Bytes) : Prop :=
  ∃ exportEntry, LogEntry.decode ⟨16,Log.maxEntryBytes⟩ entry = .ok exportEntry ∧
    ∀ raw ∈ prior, ∀ earlier, LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw = .ok earlier →
      earlier.id ≠ exportEntry.id

private def scanId (id : Digest) : List Bytes → Check Unit
  | [] => .ok ()
  | raw :: rest => do
    let earlier ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw
    require (earlier.id != id) "row.duplicate"
    scanId id rest

private theorem scanId_ok {id prior} (ok : scanId id prior = .ok ()) :
    ∀ raw ∈ prior, ∀ earlier, LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw = .ok earlier →
      earlier.id ≠ id := by
  induction prior with
  | nil => simp
  | cons head rest ih =>
    obtain ⟨e,read,ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_,distinct,tail⟩ := Profile.Checked.bind_ok.mp ok
    intro raw mem earlier decoded
    rcases List.mem_cons.mp mem with same | later
    · subst raw
      have eq := Except.ok.inj (read.symm.trans decoded)
      subst earlier
      simpa using Profile.Checked.require_ok.mp distinct
    · exact ih tail _ later _ decoded

/-- The anchor has already checked duplicate IDs within the prefix. Scan
    once for the one additional ID without constructing another index. -/
def checkFresh (prior : List Bytes) (entry : Bytes) : Check (PLift (Fresh prior entry)) := do
  let ⟨e,decoded⟩ ← OpenRow.witness (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ entry)
  let ⟨(),ok⟩ ← OpenRow.witness (scanId e.id prior)
  return ⟨⟨e,decoded,scanId_ok ok⟩⟩

structure CheckedNext (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (anchored : TallyLog.Anchored closed.verified log) (file entry body placement : Bytes)
    extends VerifiedAnchored closed anchored file entry body placement where
  nextIndex : located.evidence.index.toNat = anchored.log.checkpoint.size
  finalSize : located.verified.checkpoint.size = anchored.log.checkpoint.size + 1
  fresh : Fresh (log.entries closed.base) entry

/-- Verify an export that completes the record immediately after the tally.
    The placement proof, checkpoint and prefix ID scan cover the same entry. -/
def verifyNext (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (anchored : TallyLog.Anchored closed.verified log) (file entry body placement : Bytes) :
    Check (CheckedNext closed anchored file entry body placement) := do
  let checked ← verifyAnchored closed anchored file entry body placement
  if position : checked.located.evidence.index.toNat = anchored.log.checkpoint.size ∧
      checked.located.verified.checkpoint.size = anchored.log.checkpoint.size + 1 then
    let ⟨fresh⟩ ← checkFresh (log.entries closed.base) entry
    return ⟨checked,position.1,position.2,fresh⟩
  throw "log.consistency"

/-- Exactly the public events through the witnessed open count. -/
def render (v : MixReports.View pin code x) : Check Bytes :=
  renderAnchored v.closed v.tally.anchored

structure Verified (v : MixReports.View pin code x) (file entry body placement : Bytes) where
  reproduced : render v = .ok file
  signed : FileExport.verifyRow .events v.closed.definition.election.authorities code
    file entry body = .ok ()
  located : ResultsExportWitness.Located v.closed.definition.election.authorities.trust
    v.tally.anchored.log.checkpoint entry placement

/-- File comparison, signature and later placement all use the same checked tally. -/
def verify (v : MixReports.View pin code x) (file entry body placement : Bytes) :
    Check (Verified v file entry body placement) := do
  let result ← verifyAnchored v.closed v.tally.anchored file entry body placement
  return ⟨result.reproduced, result.signed, result.located⟩

end SafeVote.Format2.MixExport
