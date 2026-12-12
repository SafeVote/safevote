import SafeVote.Format2.DraftCommitment
import SafeVote.Format2.PreparedStatement

/-! # A successful pre-cast draft challenge

The challenger already holds the committed signing input and tracker and uses
an authorized snapshot. These theorems concern the draft being challenged.
Log inclusion, discarding the draft and generating a fresh seed for casting
require separate evidence. -/
namespace SafeVote.Format2.DraftChallenge
open Profile Cbor DraftBallot

theorem agrees_iff {savedStatement savedTracker statement tracker : Bytes} :
    agrees savedStatement savedTracker statement tracker = true ↔
      statement.isEmpty = false ∧ savedStatement = statement ∧
      savedTracker = tracker ∧ tracker = sha statement := by
  simp [agrees, and_assoc]

/-- The exact part contains the integer-suite encryption of the supplied mark
    with the nonzero nonce derived for this ballot, contest and column. -/
def EncryptsColumn (s : Snapshot) (seed : Nonce.Seed) (shape : ContestShape)
    (j mark : Nat) (part : Bytes) : Prop :=
  let nonce := Nonce.derive .int4096 ⟨seed, s.binding.digest, shape.id⟩ (.enc j.toUInt64)
  j < 2^64 ∧ 0 < nonce.val ∧ ∃ columns proofs limits : List Value,
    part = encode (.array [.text shape.id.val, .array columns, .array proofs, .array limits, .array []]) ∧
    columns[j]? = some (ContestProof.ciphertext (int4096.lifted s.key nonce.val mark))

private theorem sealed_column {s : Snapshot} {seed : Nonce.Seed} {shape : ContestShape}
    {choices : List Nat} {j mark : Nat} {part : Bytes}
    (sealed : ContestProof.sealPart shape Audit.work s.binding.digest s.key seed choices = .ok part)
    (atMark : choices[j]? = some mark) : EncryptsColumn s seed shape j mark part := by
  obtain ⟨draws, proofs, limits, prepared, encoded⟩ := ContestProof.sealPart_fields sealed
  obtain ⟨draw, atDraw, marked, derived, fits⟩ := ContestRandomness.prepare_column prepared atMark
  refine ⟨fits, derived ▸ draw.nonce_pos, _, proofs, limits, encoded, ?_⟩
  simp only [List.getElem?_map, atDraw, Option.map_some, marked, derived]

variable {pin code handle : Digest} {x : AdmissionWire.Input} {credential : Bytes}
    {v : AdmissionReport.Checked .test pin code x false}
    {a : AuthenticatedDraft.Authorized v handle credential}
    {seed : Nonce.Seed} {marks : List (List Nat)} {d : Reviewed a.snapshot Audit.work}
    {savedStatement savedTracker : Bytes}

/-- The bytes compared by the challenger commit the exact ordered contest
    references. For each supplied mark there is a recomputed part whose digest
    occupies its reference and whose corresponding ciphertext encrypts that mark. -/
theorem committed_column (prepared : AuthenticatedDraft.prepare a seed marks = .ok d)
    (matched : agrees savedStatement savedTracker (signingInput d) (tracker d).val = true)
    {i j mark : Nat} {shape : ContestShape} {choices : List Nat}
    (atContest : (a.snapshot.style.contests.zip marks)[i]? = some (shape, choices))
    (atMark : choices[j]? = some mark) :
    savedStatement = signingInput d ∧ savedTracker = sha savedStatement ∧
    ∃ part, d.val.parts[i]? = some part ∧
      (references d.val.header)[i]? = some (.array [.text shape.id.val, .bytes (sha part)]) ∧
      EncryptsColumn a.snapshot seed shape j mark part := by
  obtain ⟨_, statementEq, trackerEq, hashed⟩ := agrees_iff.mp matched
  obtain ⟨part, sealed, present, referenced⟩ := prepared_at prepared atContest
  exact ⟨statementEq, statementEq ▸ trackerEq.trans hashed, part, present, referenced,
    sealed_column sealed atMark⟩

/-- A verifier that has also matched an independently supplied attachment to
    this reference gets the same encrypted mark, or two distinct byte strings
    with equal SHA-256. The comparison of signing inputs requires no hash
    injectivity assumption. -/
theorem attachment_or_collision {s : Snapshot} {seed : Nonce.Seed} {shape : ContestShape}
    {j mark : Nat} {part attachment : Bytes} (produced : EncryptsColumn s seed shape j mark part)
    (bound : sha attachment = sha part) :
    EncryptsColumn s seed shape j mark attachment ∨ Log.Collide attachment part := by
  by_cases same : attachment = part
  · exact .inl (same ▸ produced)
  · exact .inr ⟨same, bound⟩

/-- Bind the fetched bytes with the normal part reader, using the reference
    at the challenged position. A different encryption requires a collision on
    this attachment and the recomputed part at that same position. -/
theorem fetched_column (prepared : AuthenticatedDraft.prepare a seed marks = .ok d)
    (matched : agrees savedStatement savedTracker (signingInput d) (tracker d).val = true)
    {i j mark : Nat} {shape : ContestShape} {choices : List Nat}
    (atContest : (a.snapshot.style.contests.zip marks)[i]? = some (shape, choices))
    (atMark : choices[j]? = some mark) {ref : Digest} {attachment : Bytes} {decoded : Value}
    (atReference : (references d.val.header)[i]? = some (.array [.text shape.id.val, .bytes ref.val]))
    (bound : BallotPart.bind shape ref attachment = .ok decoded) :
    EncryptsColumn a.snapshot seed shape j mark attachment ∨
      ∃ part, d.val.parts[i]? = some part ∧ Log.Collide attachment part := by
  obtain ⟨_, _, part, present, referenced, encrypted⟩ := committed_column prepared matched atContest atMark
  have sameHash : ref.val = sha part := by
    simpa using Option.some.inj (atReference.symm.trans referenced)
  have digestEq := (BallotPart.bind_ok bound).2.1.trans sameHash
  exact (attachment_or_collision encrypted digestEq).imp_right (fun hit => ⟨part, present, hit⟩)

/-- For selections identified by contest and option IDs, use the bit supplied
    by the checked mapping of the displayed option into the signed style. -/
theorem displayed_option {request : DraftSelection.Request} {raw : Bytes}
    {mapped : DraftChoices.Mapped a raw} {i : Nat} {shape : ContestShape}
    {contest : Definition.Contest} {id : Token} (position : DraftPresentation.Position contest id)
    (accepted : DraftSelection.packet a request = .ok raw)
    (resolved : DraftChoices.resolve a raw = .ok mapped)
    (row : a.style.ballot.contests[i]? = some shape)
    (active : (AuthenticatedDraft.current v).contests.find? (fun t => t.shape.id == shape.id) = some contest)
    (prepared : AuthenticatedDraft.prepare a seed mapped.marks = .ok d)
    (matched : agrees savedStatement savedTracker (signingInput d) (tracker d).val = true) :
    savedStatement = signingInput d ∧ savedTracker = sha savedStatement ∧
    ∃ r part, request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      d.val.parts[i]? = some part ∧
      (references d.val.header)[i]? = some (.array [.text shape.id.val, .bytes (sha part)]) ∧
      EncryptsColumn a.snapshot seed shape position.index (if id ∈ r.selected.val then 1 else 0) part := by
  obtain ⟨_, r, choices, found, paired, bit⟩ :=
    position.interactive accepted resolved row active seed
  obtain ⟨statementEq, trackerEq, part, present, referenced, encrypted⟩ :=
    committed_column prepared matched paired bit
  exact ⟨statementEq, trackerEq, r, part, found, present, referenced, encrypted⟩

end SafeVote.Format2.DraftChallenge
