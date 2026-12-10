import SafeVote.Format2.CompleteDraft

/-! # One-shot, process-local review of a synthetic ballot

Only the public draft and its public context survive preparation. The
application owns seed generation and disposal. Neither Lean nor this API
guarantees erasure of temporary storage. Do not serialize a session.

Lean's atomic reference swap arbitrates all aliases in this runtime. It
does not coordinate other processes, independently prepared drafts, or
network submissions. A successful finish returns a locally checked
candidate, never a reservation or receipt. -/
namespace SafeVote.Format2.DraftSession
open Profile

variable {pin code : Digest} {x : AdmissionWire.Input}

/-- Match the authenticated log prefix, not the note envelope. Renewed
    signatures on the same prefix do not invalidate review. These fields
    are compared exactly. Inferring equal underlying records from equal
    commitments still assumes collision resistance. -/
private structure Prefix where
  definition : Digest
  election : Digest
  origin : Bytes
  size : Nat
  root : Bytes
  deriving DecidableEq

private def identityOf (v : AdmissionReport.Checked .test pin code x false) : Prefix :=
  let c := v.timeline.checkpoint.checkpoint
  ⟨pin, code, c.origin, c.size, c.root⟩

private structure Pending where
  atReview : Prefix
  credential : Bytes
  draft : DraftBallot.Unsigned
  signingInput : Bytes

/-- All copies share the same one-way operation. No reference or reset
    operation is exposed. -/
structure Token where
  private mk ::
  private take : BaseIO (Option Pending)

structure Review where
  signingInput : Bytes
  tracker : Digest
  token : Token

structure Completed where
  entry : LogEntry
  header : BallotHeader
  body : LockedLog.Earlier

private def store (p : Pending) : BaseIO Token := do
  let cell ← IO.mkRef (some p)
  -- ST.Ref.swap is atomic. The first operation removes the draft before
  -- any comparison, decoding or signature check, including failing ones.
  return ⟨cell.swap none⟩

/-- Keep only public values after the private preparer returns. -/
def beginAuthorized {v : AdmissionReport.Checked .test pin code x false}
    {handle : Digest} {credentialBody : Bytes}
    (a : AuthenticatedDraft.Authorized v handle credentialBody) (seed : Nonce.Seed)
    (marks : List (List Nat)) : BaseIO (Check Review) := do
  match AuthenticatedDraft.prepare a seed marks with
  | .error e => return .error e
  | .ok draft =>
    let input := DraftBallot.signingInput draft
    let token ← store ⟨identityOf v, credentialBody, draft.val, input⟩
    return .ok ⟨input, ContestProof.digest input, token⟩

/-- Low-level marks are in canonical encrypted-column order. The producer
    supplies a fresh private seed. No signing key crosses this boundary. -/
def beginReview (v : AdmissionReport.Checked .test pin code x false)
    (handle : Digest) (credentialBody : Bytes) (seed : Nonce.Seed)
    (marks : List (List Nat)) : BaseIO (Check Review) := do
  match AuthenticatedDraft.authorize v handle credentialBody with
  | .error e => return .error e
  | .ok a => beginAuthorized a seed marks

def cancel (token : Token) : BaseIO (Check Unit) := do
  match ← token.take with
  | none => return .error "session.consumed"
  | some _ => return .ok ()

private def complete (p : Pending) (v : AdmissionReport.Checked .test pin code x false)
    (signature : Bytes) : Check Completed := do
  if p.atReview ≠ identityOf v then throw "session.changed"
  -- Re-establish the proof against the supplied report. Keeping this
  -- report in the token would also keep the full public roll and log.
  let d := p.draft
  let a ← AuthenticatedDraft.authorize v d.header.handle p.credential
  match checked : DraftBallot.checkParts a.snapshot Audit.work d.header d.parts with
  | .error e => throw e
  | .ok () =>
    let reviewed : DraftBallot.Reviewed a.snapshot Audit.work := ⟨d, checked⟩
    require (DraftBallot.signingInput reviewed == p.signingInput) "session.changed"
    let candidate ← CompleteDraft.finish a reviewed signature
    return ⟨candidate.entry, candidate.header, candidate.body⟩

/-- Supply a freshly verified pre-close report. The caller is responsible
    for obtaining the latest prefix. A changed prefix or a bad signature
    consumes the token just like successful completion or cancellation. -/
def finish (token : Token) (v : AdmissionReport.Checked .test pin code x false)
    (signature : Bytes) : BaseIO (Check Completed) := do
  match ← token.take with
  | none => return .error "session.consumed"
  | some p => return complete p v signature

/-- Take the token before parsing replacement evidence. Even a failed
    refresh retires the draft, and a losing concurrent caller does no replay. -/
def finishFrom (token : Token) (definition election evidence signature : Bytes) :
    BaseIO (Check Completed) := do
  match ← token.take with
  | none => return .error "session.consumed"
  | some p => return do
    let expected ← DefinitionReport.digest definition
    let electionCode ← DefinitionReport.digest election
    let packet ← AdmissionWire.read evidence
    let verified ← AdmissionReport.verify .test expected electionCode packet
    complete p verified signature

end SafeVote.Format2.DraftSession
