import SafeVote.Format2.ContestProof

/-! # Private, offline format 2 integer ballot preparation

The caller supplies the authenticated election, amendment state, credential
and next revision. This is the public-tag class only. There is no signing
key, admission decision, publication or network access here. -/

namespace SafeVote.Format2.DraftBallot
open Profile ContestProof

/-- The caller must authenticate this snapshot at the intended log position.
    In particular, never reconstruct it from an untrusted ballot alone. -/
structure Snapshot where
  suite : SuiteSpec
  version : UInt64
  election : Digest
  state : UInt64
  key : Nat
  style : BallotStyle
  binding : BallotHeader.Binding

/-- Both limits apply across the entire style, before any proof work. -/
def allowed (s : Snapshot) (budget : ContestRandomness.Budget) : Check Unit := do
  let some registered := SuiteSpec.registered s.suite.id | throw "suite.unknown"
  require (decide (registered = s.suite)) "suite.params"
  require (decide (registered = SuiteSpec.int4096)) "class.unsupported"
  require (s.state != 0 || s.election == s.binding.amendment) "ballot.state"
  require (s.binding.revision != 0) "ballot.revision"
  require (s.binding.styleId == s.style.id && !s.style.contests.isEmpty) "ballot.style"
  require (s.style.contests.length ≤ headerLimit &&
    (s.style.contests.map (·.columns)).sum ≤ budget.maxColumns.toNat &&
    (s.style.contests.map fun c => ContestRandomness.cost c + c.textCiphertexts).sum ≤
      budget.maxDerivations.toNat) "limits.exceeded"

/-- This checks encrypted parts of an unsigned draft or of a separately
    authenticated header. It never treats the signature field as evidence. -/
def checkParts (s : Snapshot) (budget : ContestRandomness.Budget) (header : BallotHeader)
    (parts : List Bytes) : Check Unit := do
  allowed s budget
  require ((BallotHeader.codec.encode header).size ≤ headerLimit) "row.oversize"
  require (header.handle == s.binding.handle) "ballot.handle"
  require (header.state == s.state) "ballot.state"
  require (header.credentialId == s.binding.credentialId) "ballot.credential"
  require (header.revision == s.binding.revision) "ballot.revision"
  BallotPart.checkStyle s.style header
  require (parts.length ≥ s.style.contests.length) "row.missing"
  require (parts.length == s.style.contests.length) "ballot.part"
  let hb := (BallotHeader.binding s.binding.amendment header).digest
  for shape in s.style.contests, ref in header.parts.val, part in parts do
    verify shape budget hb s.key ref.2 part

/-- This object cannot contain a signature. The platform must authorize
    the exact signing input after review, and authenticate any signed row. -/
structure Unsigned where
  header : BallotHeader
  blank : header.signature.val = ByteArray.empty
  parts : List Bytes

/-- A successful preparation carries evidence that the public check ran
    against the same election, ordered parts and unsigned header. -/
abbrev Reviewed (s : Snapshot) (budget : ContestRandomness.Budget) :=
  { d : Unsigned // checkParts s budget d.header d.parts = .ok () }

/-- Capture the original election code and protocol version from the snapshot
    checked during preparation. Neither is a new caller argument at review. -/
def signingInput {s : Snapshot} {budget : ContestRandomness.Budget} (d : Reviewed s budget) :=
  BallotHeader.signingInput s.version s.election d.val.header

def tracker {s : Snapshot} {budget : ContestRandomness.Budget} (d : Reviewed s budget) : Digest :=
  digest (signingInput d)

/-- Attach bytes supplied by the signing platform without changing the
    reviewed statement. Size and framing are checked here. The separate
    credential verifier is responsible for authenticating these bytes. -/
def withSignature {s : Snapshot} {budget : ContestRandomness.Budget} (d : Reviewed s budget)
    (signature : Bytes) : Check BallotHeader :=
  if h : signature.size ≤ headerLimit then
    if signature.size = 0 then .error "ballot.signature"
    else
      let header := { d.val.header with signature := ⟨signature, h⟩ }
      if (BallotHeader.codec.encode header).size ≤ headerLimit then .ok header
      else .error "row.oversize"
  else .error "row.oversize"

theorem withSignature_ok {s : Snapshot} {budget : ContestRandomness.Budget} {d : Reviewed s budget}
    {signature : Bytes} {header : BallotHeader}
    (ok : withSignature d signature = .ok header) :
    (BallotHeader.codec.encode header).size ≤ headerLimit ∧
    header.signature.val = signature ∧ signature.size ≠ 0 ∧
    BallotHeader.signingInput s.version s.election header = signingInput d := by
  unfold withSignature at ok
  split at ok
  · split at ok
    · cases ok
    rename_i nonempty
    dsimp only at ok
    split at ok
    · rename_i size
      cases ok
      exact ⟨size, rfl, nonempty, rfl⟩
    · cases ok
  · cases ok

/-- Use a single fresh seed across the distinct contest tokens of the style.
    Fail the whole operation if any part fails. Nothing private is returned. -/
def prepare (s : Snapshot) (budget : ContestRandomness.Budget) (seed : Nonce.Seed)
    (marks : List (List Nat)) : Check (Reviewed s budget) := do
  allowed s budget
  require (marks.length == s.style.contests.length) "ballot.style"
  let binding := s.binding
  let hb := binding.digest
  let parts ← (s.style.contests.zip marks).mapM fun (shape, choices) =>
    sealPart shape budget hb s.key seed choices
  let refs := (s.style.contests.zip parts).map fun (shape, raw) => (shape.id, digest raw)
  if h : 1 ≤ refs.length ∧ refs.length ≤ headerLimit then
    let header : BallotHeader := ⟨binding.handle, binding.credentialId, s.state,
      binding.revision, binding.styleId, ⟨refs, h⟩, ⟨.empty, by decide⟩⟩
    match ok : checkParts s budget header parts with
    | .error reason => throw reason
    | .ok () => return ⟨⟨header, rfl, parts⟩, ok⟩
  else throw "ballot.style"

end SafeVote.Format2.DraftBallot
