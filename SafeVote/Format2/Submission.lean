import SafeVote.Format2.SubmissionWire
import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.TallyReport

/-! Check a signed candidate against an authenticated pre-close prefix.
This is the same account transition used in whole-election replay. A result
is relative to that prefix. It neither appends a row nor issues a receipt. -/
namespace SafeVote.Format2.Submission
open Profile
open Lean (Json toJson)

variable {pin code : Digest} {x : AdmissionWire.Input}

structure Candidate (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) where
  header : BallotHeader
  update : Audit.Updated v.final header.handle
    (AmendedAccount.Ballot v.timeline.view.current.checked.election v.timeline.view.ids
      s.decoded s.body header)
  retained : List (Cbor.Token × Digest)
  selected : DefinitionSelection.select v.timeline.view update.old.registration.leaf header =
    .ok retained

variable {v : AdmissionReport.Checked .test pin code x false} {s : SubmissionWire.Input}

/-- Only the registered account can advance, by exactly one revision and
    under its currently active credential. -/
theorem Candidate.transition (c : Candidate v s) :
    c.header.revision.toNat = c.update.old.admission.ballots + 1 ∧
    c.header.credentialId = c.update.old.current.id ∧
    c.header.styleId = c.update.old.registration.leaf.styleId ∧
    ∀ tag, tag ≠ c.header.handle.val → c.update.table[tag]? = v.final[tag]? :=
  ⟨c.update.checked.revision, c.update.checked.credential, c.update.checked.styled,
    c.update.unchanged⟩

def validate (v : AdmissionReport.Checked .test pin code x false) (s : SubmissionWire.Input) :
    Check (Candidate v s) := do
  let rules := x.rules
  let projected : Audit.Input := ⟨x.rows ++ [⟨s.entry, none⟩], rules.ceremony,
    rules.note, rules.lock, rules.head, x.roll, x.ballots ++ [s.body]⟩
  require (Audit.fits projected) "limits.exceeded"
  have pinned : (BallotContext.History.mk v.timeline.start.pin (ContestProof.digest x.rules.head)
    v.timeline.ceremony.digest v.timeline.ceremony.keys [] (by decide)).code = code :=
    (DefinitionTimeline.verifyRows_pins v.replayed).code
  match bound : BallotHeader.bind 1 code s.decoded s.body.header with
  | .error e => throw e
  | .ok header =>
    let update ← AmendedAccount.ballot v.final v.timeline.view.current.checked.election
      v.timeline.view.ids s.decoded s.body header (pinned.symm ▸ bound)
    match selected : DefinitionSelection.select v.timeline.view update.old.registration.leaf header with
    | .error e => throw e
    | .ok kept => return ⟨header,update,kept,selected⟩

/-- Signers receive the exact next checkpoint text. The prior root alone
    cannot identify the next entry or the election's origin. -/
def proposalFor (history : AdmissionWire.Input) (raw : Bytes)
    (checkpoint : Log.Checkpoint) : Check Bytes := do
  require (checkpoint.extensions.isEmpty && checkpoint.size == history.rules.entries.length)
    "log.checkpoint"
  let entries := history.rules.entries ++ [raw]
  let some text := Log.printCheckpoint ⟨checkpoint.origin, entries.length, Log.mth entries, []⟩
    | throw "log.checkpoint"
  return text

def proposal (history : AdmissionWire.Input) (ballot : SubmissionWire.Input)
    (checkpoint : Log.Checkpoint) : Check Bytes :=
  proposalFor history ballot.entry checkpoint

def certified {α : Type} (op : Check α) : Check { v // op = .ok v } :=
  match op with
  | .error e => .error e
  | .ok value => .ok ⟨value, rfl⟩

/-- The same independently checked prefix and candidate underlie the
    proposal text and any later confirmation. Only byte lengths are
    needed in addition to the decoded evidence. -/
structure Prepared where
  pin : Digest
  code : Digest
  prefixSize : Nat
  ballotSize : Nat
  history : AdmissionWire.Input
  ballot : SubmissionWire.Input
  prior : AdmissionReport.Checked .test pin code history false
  verified : AdmissionReport.verify .test pin code history = .ok prior
  candidate : Candidate prior ballot
  accepted : validate prior ballot = .ok candidate
  reply : String

private def render (verified : AdmissionReport.Checked .test pin code x false)
    (ballot : SubmissionWire.Input) (candidate : Candidate verified ballot)
    (propose : Bool) : Check String := do
  let checkpoint := verified.timeline.checkpoint.checkpoint
  let mut fields := []
  if propose then
    let text ← proposal x ballot checkpoint
    let some encoded := String.fromUTF8? (Log.base64 text) | throw "log.checkpoint"
    fields := [("checkpoint", toJson encoded)]
  return (Json.mkObj (fields ++ [("check", toJson "candidate"),
    ("root", toJson (Hash.Sha256.Hex.encode checkpoint.root)),
    ("position", toJson checkpoint.size), ("revision", toJson candidate.header.revision.toNat),
    ("tracker", toJson (Hash.Sha256.Hex.encode ballot.decoded.id.val))])).compress

/-- A prior replay is useful only under the pins used to check it. -/
structure Prior (pin code : Digest) where
  history : AdmissionWire.Input
  checked : AdmissionReport.Checked .test pin code history false
  verified : AdmissionReport.verify .test pin code history = .ok checked

def checkPrior (pin code : Digest) (prefixBytes : Bytes) : Check (Prior pin code) := do
  let history ← AdmissionWire.read prefixBytes
  let verified ← certified (AdmissionReport.verify .test pin code history)
  return ⟨history, verified.val, verified.property⟩

def prepareCandidate (prior : Prior pin code) (ballot : SubmissionWire.Input)
    (prefixSize ballotSize : Nat) (propose : Bool) : Check Prepared := do
  let candidate ← certified (validate prior.checked ballot)
  let reply ← render prior.checked ballot candidate.val propose
  return ⟨pin, code, prefixSize, ballotSize, prior.history, ballot,
    prior.checked, prior.verified, candidate.val, candidate.property, reply⟩

def prepare (mode : UInt32) (definition election input : Bytes) (propose : Bool) :
    Check Prepared := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let (prefixBytes, submission) ← TallyReport.pair DefinitionWire.maxBytes input
  let ballot ← SubmissionWire.read submission
  let prior ← checkPrior pin code prefixBytes
  prepareCandidate prior ballot prefixBytes.size submission.size propose

def check (mode : UInt32) (definition election input : Bytes) (propose := false) : Check String :=
  (prepare mode definition election input propose).map Prepared.reply

end SafeVote.Format2.Submission
