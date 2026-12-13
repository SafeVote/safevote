import SafeVote.Format2.MixReports
import SafeVote.Format2.FileExport

/-! Witnessed publication of the events file from the same closed election,
detached shuffle stages, guardian openings, ballot reports and counts. -/
namespace SafeVote.Format2.MixExport
open Profile

variable {pin code : Digest} {x : MixReports.Input}

/-- Exactly the public events through the witnessed open count. The final LF
is part of the file that an election official signs and a reviewer receives. -/
def render (v : MixReports.View pin code x) : Check Bytes := do
  let text ← RecordExport.eventsAt pin code v.tally.anchored
  return text.toUTF8.push 10

structure Verified (v : MixReports.View pin code x) (file entry body placement : Bytes) where
  reproduced : render v = .ok file
  signed : FileExport.verifyRow .events v.closed.definition.election.authorities code
    file entry body = .ok ()
  located : ResultsExportWitness.Located v.closed.definition.election.authorities.trust
    v.tally.anchored.log.checkpoint entry placement

/-- File comparison, signature and later placement all use the same checked tally. -/
def verify (v : MixReports.View pin code x) (file entry body placement : Bytes) :
    Check (Verified v file entry body placement) := do
  require (entry.size ≤ Log.maxEntryBytes && body.size ≤ headerLimit) "row.oversize"
  match rendered : render v with
  | .error why => throw why
  | .ok content =>
    if equal : content = file then
      match signed : FileExport.verifyRow .events v.closed.definition.election.authorities code
          file entry body with
      | .error why => throw why
      | .ok () =>
        let located ← ResultsExportWitness.verify v.closed.definition.election.authorities.trust
          v.tally.anchored.log.checkpoint entry placement
        return ⟨equal ▸ rendered,signed,located⟩
    else throw "export.mismatch"

end SafeVote.Format2.MixExport
