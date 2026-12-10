import SafeVote.Format2.AdmissionReport

/-! # Compare two witnessed pre-close histories under the same pins

The first SVA1 is length-framed and the second occupies the remaining
bytes. Equal histories are allowed. An extension establishes continuity
of the committed entries, not freshness of the later checkpoint. -/
namespace SafeVote.Format2.AdmissionPrefix
open Profile
open Lean (Json toJson)

variable {kind : Definition.Mode} {pin code : Digest} {x y : AdmissionWire.Input}

def report (earlier : AdmissionReport.Checked kind pin code x)
    (later : AdmissionReport.Checked kind pin code y) : Check String :=
  if LockedLog.rawPrefix x.rules.entries y.rules.entries then
    let prior := earlier.timeline.checkpoint.checkpoint
    let current := later.timeline.checkpoint.checkpoint
    .ok (Json.mkObj [("size",toJson current.size),
      ("root",toJson (Hash.Sha256.Hex.encode current.root)),
      ("replacements",toJson later.changes.length), ("priorSize",toJson prior.size),
      ("priorRoot",toJson (Hash.Sha256.Hex.encode prior.root)),
      ("priorReplacements",toJson earlier.changes.length)]).compress
  else .error "log.consistency"

theorem report_prefix (earlier : AdmissionReport.Checked kind pin code x)
    (later : AdmissionReport.Checked kind pin code y) {output : String}
    (accepted : report earlier later = .ok output) :
    y.rules.entries.take x.rules.entries.length = x.rules.entries := by
  by_cases kept : LockedLog.rawPrefix x.rules.entries y.rules.entries = true
  · exact LockedLog.rawPrefix_ok kept
  · simp [report, kept] at accepted

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let limit := DefinitionWire.maxBytes
  require (input.size ≤ 4 + 2 * limit) "limits.exceeded"
  let (first, cursor) ← (PacketReader.frame limit).run {input, remaining := limit}
  require (input.size - cursor.pos ≤ limit) "limits.exceeded"
  let earlier ← AdmissionWire.read first
  let later ← AdmissionWire.read (input.extract cursor.pos input.size)
  let kind := if mode == 0 then Definition.Mode.test else Definition.Mode.live
  let before ← AdmissionReport.verify kind pin code earlier
  let after ← AdmissionReport.verify kind pin code later
  report before after

end SafeVote.Format2.AdmissionPrefix
