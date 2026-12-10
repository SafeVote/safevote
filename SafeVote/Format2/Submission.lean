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

def check (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let (prefixBytes, submission) ← TallyReport.pair DefinitionWire.maxBytes input
  let ballot ← SubmissionWire.read submission
  let history ← AdmissionWire.read prefixBytes
  let verified ← AdmissionReport.verify .test pin code history
  let candidate ← validate verified ballot
  let checkpoint := verified.timeline.checkpoint.checkpoint
  return (Json.mkObj [("check", toJson "candidate"),
    ("root", toJson (Hash.Sha256.Hex.encode checkpoint.root)),
    ("position", toJson checkpoint.size), ("revision", toJson candidate.header.revision.toNat),
    ("tracker", toJson (Hash.Sha256.Hex.encode ballot.decoded.id.val))]).compress

end SafeVote.Format2.Submission
