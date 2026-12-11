import SafeVote.Format2.Receipt
import SafeVote.Format2.AmendedTally

/-! Lookup in one fully recounted SVX1. Admission, selection and the
    survival of a contest part are three distinct properties. -/
namespace SafeVote.Format2.AmendedReceipt
open Profile
open Lean (Json toJson)

abbrev maxBytes := Receipt.maxBytes

private def lookup {pin code} (view : AmendedTally.View .test pin code)
    (tracker : Digest) (revision : UInt64) : String × List Cbor.Token :=
  match Receipt.locate view.closed.audit.receipts (fun r => r.tracker.val)
      (fun r => r.header.revision) tracker revision with
  | .missing => ("missing", [])
  | .mismatch => ("mismatch", [])
  | .found row =>
    match view.closed.selected.find? (·.position == row.position) with
    | none => ("excluded", [])
    | some selected =>
      let parts := selected.retained.map Prod.fst
      (if parts.isEmpty then "selected-empty" else "selected", parts)

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let q ← Receipt.request definitionPin electionCode input
  let view ← AmendedTally.read .test q.pin q.code q.record
  let (status, parts) := lookup view q.tracker q.revision
  let cp := view.tally.anchored.log.checkpoint
  let unknown := view.closed.certified.votingUnknown ++ view.closed.certified.canvassUnknown ++
    view.tally.results.flatMap Tally.Result.unknown
  return (Json.mkObj [("root", toJson (Hash.Sha256.Hex.encode cp.root)),
    ("size", toJson cp.size), ("status", toJson status), ("parts", toJson (parts.map (·.val))),
    ("unchecked", toJson unknown)]).compress

@[export safevote_lean_amended_receipt_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  Receipt.respond check mode input

end SafeVote.Format2.AmendedReceipt
