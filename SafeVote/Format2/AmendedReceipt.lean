import SafeVote.Format2.AmendedTally

/-! Lookup in one fully recounted SVX1. Admission, selection and the
    survival of a contest part are three distinct properties. -/
namespace SafeVote.Format2.AmendedReceipt
open Profile
open Lean (Json toJson)

def maxBytes := 36 + DefinitionWire.maxBytes

private def lookup {pin code} (view : AmendedTally.View .test pin code)
    (tracker : Digest) (revision : UInt64) : String × List Cbor.Token :=
  match view.closed.audit.receipts.filter (·.tracker == tracker) with
  | [] => ("missing", [])
  | [row] =>
    if row.header.revision != revision then ("mismatch", [])
    else match view.closed.selected.find? (·.position == row.position) with
      | none => ("excluded", [])
      | some selected =>
        let parts := selected.retained.map Prod.fst
        (if parts.isEmpty then "selected-empty" else "selected", parts)
  | _ => ("mismatch", [])

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  require (input.size ≤ maxBytes) "limits.exceeded"
  require (36 < input.size) "invalid-wire"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let tracker ← DefinitionReport.digest (input.extract 0 32)
  let revision := HistoryWire.word input 32
  require (0 < revision && revision ≤ 256) "invalid-wire"
  let view ← AmendedTally.read .test pin code (input.extract 36 input.size)
  let (status, parts) := lookup view tracker revision.toUInt64
  let cp := view.tally.anchored.log.checkpoint
  let unknown := view.closed.certified.votingUnknown ++ view.closed.certified.canvassUnknown ++
    view.tally.results.flatMap Tally.Result.unknown
  return (Json.mkObj [("root", toJson (Hash.Sha256.Hex.encode cp.root)),
    ("size", toJson cp.size), ("status", toJson status), ("parts", toJson (parts.map (·.val))),
    ("unchecked", toJson unknown)]).compress

@[export safevote_lean_amended_receipt_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + maxBytes then "refuse limits.exceeded"
  else match check mode (input.extract 0 32) (input.extract 32 64) (input.extract 64 input.size) with
    | .ok report => report
    | .error reason => "refuse " ++ reason

end SafeVote.Format2.AmendedReceipt
