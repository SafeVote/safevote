import SafeVote.Format2.OpenAdmission
import SafeVote.Format2.SubmissionWire
import SafeVote.Format2.TallyReport

/-! Witnessed history queries for the opt-in integer open recording store. -/
namespace SafeVote.Format2.OpenStore
open Profile
open Lean (Json toJson)

/-- All store queries authenticate the same class of history eligible for a
    new open ballot recording, including when the history has no ballots yet. -/
def check (pin code : Digest) (x : AdmissionWire.Input) :
    Check (OpenAdmission.Checked pin code x) := do
  let v ← OpenAdmission.check pin code x
  require (← ClockCommand.manualValue v.definition.value) "class.unsupported"
  require (v.definition.election.policy.acceptance == .auto) "class.unsupported"
  return v

def head (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let x ← AdmissionWire.read input
  let v ← check pin code x
  let cp := v.verified.view.witnessed.log.checkpoint
  return (Json.mkObj [("size",toJson cp.size),("root",toJson (Hash.Sha256.Hex.encode cp.root))]).compress

/-- In a replayed history the audit bound each ballot's public revision to
    its signed header. The row ID is the digest of the signing input, so an
    independently valid signature on the same input finds the original row. -/
def matchesBallot (tracker : Digest) (revision : UInt64) (raw : Bytes) : Bool := Id.run do
  let .ok entry := LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw | return false
  let [.bytes _,.bytes _,.uint _,.uint n] := entry.publicFields | return false
  return entry.rowType.val == "ballot-header" && entry.id == tracker && n == revision

def position (rows : List Bytes) (tracker : Digest) (revision : UInt64) : Option Nat :=
  rows.findIdx? (matchesBallot tracker revision)

/-- The caller must validate the supplied signature and all parts at the
    original predecessor before releasing a stored receipt. -/
def locate (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let (history, submission) ← TallyReport.pair DefinitionWire.maxBytes input
  let x ← AdmissionWire.read history
  let _ ← check pin code x
  let missing := (Json.mkObj [("check",toJson "missing")]).compress
  let .ok s := SubmissionWire.read submission | return missing
  let .ok h := BallotHeader.bind 1 code s.decoded s.body.header | return missing
  let some i := position x.rules.entries s.decoded.id h.revision | return missing
  return (Json.mkObj [("check",toJson "located"),("position",toJson i),
    ("tracker",toJson (Hash.Sha256.Hex.encode s.decoded.id.val))]).compress

def prefixReport {pin code : Digest} {x y : AdmissionWire.Input}
    (before : OpenAdmission.Checked pin code x) (after : OpenAdmission.Checked pin code y) :
    Check String :=
  if LockedLog.rawPrefix x.rules.entries y.rules.entries then
    let prior := before.verified.view.witnessed
    let current := after.verified.view.witnessed
    .ok (Json.mkObj [("size",toJson current.log.checkpoint.size),
      ("root",toJson (Hash.Sha256.Hex.encode current.log.checkpoint.root)),
      ("replacements",toJson current.changes.length),("priorSize",toJson prior.log.checkpoint.size),
      ("priorRoot",toJson (Hash.Sha256.Hex.encode prior.log.checkpoint.root)),
      ("priorReplacements",toJson prior.changes.length)]).compress
  else .error "log.consistency"

def «prefix» (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let limit := DefinitionWire.maxBytes
  require (input.size ≤ 4 + 2 * limit) "limits.exceeded"
  let (first, cursor) ← (PacketReader.frame limit).run {input,remaining := limit}
  require (input.size - cursor.pos ≤ limit) "limits.exceeded"
  let x ← AdmissionWire.read first
  let y ← AdmissionWire.read (input.extract cursor.pos input.size)
  let before ← check pin code x
  let after ← check pin code y
  prefixReport before after

end SafeVote.Format2.OpenStore
