import SafeVote.Format2.OpenAdmission
import SafeVote.Format2.Recording

/-! Record an integer open ballot in a manually closed, unamended test election.
The witness receives a proposal only after the account transition has verified
the signed submission. The returned SVA1 is replayed under both original pins. -/
namespace SafeVote.Format2.OpenRecording
open Profile
open Lean (Json toJson)

variable {pin code : Digest} {x : AdmissionWire.Input}

structure Candidate (v : OpenAdmission.Checked pin code x) (s : SubmissionWire.Input) where
  header : BallotHeader
  update : Audit.Updated v.verified.scan.final header.handle
    (Audit.Ballot Audit.work s.decoded s.body header)

private def ballot {c : LockedLog.Config} {styles : List Definition.Style}
    (table : Audit.Accounts c styles) (s : SubmissionWire.Input) :
    Check ((h : BallotHeader) × Audit.Updated table h.handle (Audit.Ballot Audit.work s.decoded s.body h)) := do
  match bound : BallotHeader.bind c.version c.history.code s.decoded s.body.header with
  | .error e => throw e
  | .ok h =>
    let updated ← Audit.ballot table Audit.work s.decoded s.body h bound
    return ⟨h,updated⟩

def validate (v : OpenAdmission.Checked pin code x) (s : SubmissionWire.Input) :
    Check (Candidate v s) := do
  require (← ClockCommand.manualValue v.definition.value) "class.unsupported"
  require (v.definition.election.policy.acceptance == .auto) "class.unsupported"
  require (Audit.fits (OpenAdmission.snapshot (Recording.extend x s x.rules.note))) "limits.exceeded"
  let ⟨h,update⟩ ← ballot v.verified.scan.final s
  return ⟨h,update⟩

structure Recorded (v : OpenAdmission.Checked pin code x) (s : SubmissionWire.Input) (note : Bytes) where
  history : Bytes
  candidate : Candidate v s
  exactBytes : AdmissionWire.read history = .ok (Recording.extend x s note)
  replay : OpenAdmission.Checked pin code (Recording.extend x s note)
  verified : OpenAdmission.check pin code (Recording.extend x s note) = .ok replay
  signed : Log.Note
  parsed : Log.readNote note = some signed
  proposed : Submission.proposalFor x s.entry v.verified.view.witnessed.log.checkpoint = .ok signed.text

def record (prior : OpenAdmission.Checked pin code x) (s : SubmissionWire.Input) (note : Bytes) :
    Check (Recorded prior s note) := do
  let candidate ← validate prior s
  let next := Recording.extend x s note
  let history := Recording.encode next
  letI : DecidableEq AdmissionWire.Input := Recording.inputDecEq
  match parsed : AdmissionWire.read history with
  | .error e => throw e
  | .ok recovered => do
    if eq : recovered = next then
      let replay ← Submission.certified (OpenAdmission.check pin code next)
      let checkpoint := prior.verified.view.witnessed.log.checkpoint
      require (replay.val.verified.view.witnessed.log.checkpoint.origin == checkpoint.origin) "log.origin"
      match read : Log.readNote note, proposed : Submission.proposalFor x s.entry checkpoint with
      | some signed, .ok text =>
        if exactText : text = signed.text then
          return ⟨history, candidate, parsed.trans (congrArg Except.ok eq), replay.val,
            replay.property, signed, read, proposed.trans (congrArg Except.ok exactText)⟩
        else throw "log.checkpoint"
      | _, _ => throw "log.checkpoint"
    else throw "invalid-wire"

def report {prior : OpenAdmission.Checked pin code x} {s note}
    (r : Recorded prior s note) : Check String := do
  let some history := String.fromUTF8? (Log.base64 r.history) | throw "invalid-wire"
  let checkpoint := r.replay.verified.view.witnessed.log.checkpoint
  let root := toJson (Hash.Sha256.Hex.encode checkpoint.root)
  let head := Json.mkObj [("root",root),("size",toJson checkpoint.size),("window",Json.null)]
  return (Json.mkObj [("check",toJson "recorded"),
    ("position",toJson prior.verified.view.witnessed.log.checkpoint.size),
    ("tracker",toJson (Hash.Sha256.Hex.encode s.decoded.id.val)),("root",root),
    ("revision",toJson r.candidate.header.revision.toNat),("history",toJson history),
    ("windowHead",head)]).compress

def propose (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let (prefixBytes, submission) ← TallyReport.pair DefinitionWire.maxBytes input
  let ballot ← SubmissionWire.read submission
  let x ← AdmissionWire.read prefixBytes
  let prior ← OpenAdmission.check pin code x
  let candidate ← validate prior ballot
  let checkpoint := prior.verified.view.witnessed.log.checkpoint
  let text ← Submission.proposalFor x ballot.entry checkpoint
  let some encoded := String.fromUTF8? (Log.base64 text) | throw "log.checkpoint"
  return (Json.mkObj [("checkpoint",toJson encoded),("check",toJson "candidate"),
    ("root",toJson (Hash.Sha256.Hex.encode checkpoint.root)),("position",toJson checkpoint.size),
    ("revision",toJson candidate.header.revision.toNat),
    ("tracker",toJson (Hash.Sha256.Hex.encode ballot.decoded.id.val))]).compress

def check (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  require (input.size ≤ Recording.maxBytes) "limits.exceeded"
  let ((prefixBytes, ballotBytes, note), _) ← Recording.parse.run {input, remaining := Recording.maxBytes}
  let ballot ← SubmissionWire.read ballotBytes
  let x ← AdmissionWire.read prefixBytes
  Recording.checkSize prefixBytes.size ballotBytes.size x note
  let prior ← OpenAdmission.check pin code x
  report (← record prior ballot note)

end SafeVote.Format2.OpenRecording
