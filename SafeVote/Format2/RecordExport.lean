import SafeVote.Format2.TallyReport

/-! Deterministic public participation and event files from a witnessed SVT1
    tally. The caller appends one LF before hashing the UTF-8 file. -/
namespace SafeVote.Format2.RecordExport
open Profile
open Lean (Json toJson)

private def file (pin code : Digest) (checkpoint : Log.Checkpoint)
    (profile : String) (payload : String × Json) : String :=
  let hex := Hash.Sha256.Hex.encode
  (Json.mkObj [("profile", toJson profile), ("definition", toJson (hex pin.val)),
    ("election", toJson (hex code.val)), ("checkpoint", Json.mkObj [
      ("root", toJson (hex checkpoint.root)), ("size", toJson checkpoint.size)]), payload]).compress

/-- Only the handle survives the canvass projection. The checked selection's
    no_duplicates theorem gives one entry per participating handle. Sorting
    the fixed-width hex strings makes the file independent of roll order. -/
def participation {pin code : Digest} (view : TallyReport.View .test pin code) : Check String := do
  let handles := (view.closed.counted.map fun ballot => Hash.Sha256.Hex.encode ballot.handle).mergeSort
  return file pin code view.tally.anchored.log.checkpoint "safevote-participation-v1" ("handles", toJson handles)

/-- Enumerate the exact leaves bound to the final checkpoint. An unknown
    noncritical event retains its public type and version at its own position. -/
def eventsAt (pin code : Digest) {trust : Log.CheckpointTrust} {base : Lifecycle.Input}
    {suffix : TallyLog.Input} (anchored : TallyLog.AnchoredWith trust base suffix) : Check String := do
  let entries := suffix.entries base
  let rows ← entries.zipIdx.mapM fun (raw, position) => do
    let entry ← LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw
    return Json.mkObj [("position", toJson position), ("rowType", toJson entry.rowType.val),
      ("version", toJson (toString entry.version)), ("critical", toJson entry.critical)]
  return file pin code anchored.log.checkpoint "safevote-events-v1" ("events", toJson rows)

def events {pin code : Digest} (view : TallyReport.View .test pin code) : Check String :=
  eventsAt pin code view.tally.anchored

end SafeVote.Format2.RecordExport
