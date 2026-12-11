import SafeVote.Format2.DraftFits
import SafeVote.Format2.PreparedStatement
import SafeVote.Format2.ResponseWire

/-! # From a named option to the proof in the completed ballot

Follow one checked display position through preparation, attachment of the
signature and the worker's successful finish. The signed references and the
submitted bodies are related by construction, without inverting any digest.
The take of the original review is a premise. Completion does not establish
that the resulting candidate was recorded. -/

namespace SafeVote.Format2.DraftSession
open Profile DraftBallot ContestProof

private theorem attached_fields {s : Snapshot} {d : Reviewed s Audit.work}
    {signature : Bytes} {h : BallotHeader} (attached : withSignature d signature = .ok h)
    (amendment : Digest) :
    BallotHeader.binding amendment h = BallotHeader.binding amendment d.val.header ∧
    h.parts = d.val.header.parts := by
  unfold withSignature at attached
  split at attached
  · split at attached
    · cases attached
    · dsimp only at attached
      split at attached
      · cases attached
        exact ⟨rfl, rfl⟩
      · cases attached
  · cases attached

private theorem prepared_fields {s : Snapshot} {d : Reviewed s Audit.work}
    {seed : Nonce.Seed} {marks : List (List Nat)}
    (made : DraftBallot.prepare s Audit.work seed marks = .ok d) :
    BallotHeader.binding s.binding.amendment d.val.header = s.binding ∧
    d.val.parts.length = s.style.contests.length ∧
    d.val.header.parts.val = (s.style.contests.zip d.val.parts).map
      (fun (shape, part) => (shape.id, digest part)) := by
  unfold DraftBallot.prepare at made
  obtain ⟨_, _, made⟩ := Profile.Checked.bind_ok.mp made
  obtain ⟨_, count, made⟩ := Profile.Checked.bind_ok.mp made
  obtain ⟨parts, sealed, made⟩ := Profile.Checked.bind_ok.mp made
  have length := (traversal sealed).1
  rw [List.length_zip, beq_iff_eq.mp (Profile.Checked.require_ok.mp count), Nat.min_self] at length
  dsimp only at made
  split at made
  · split at made
    · cases made
    · cases made
      exact ⟨rfl, length, rfl⟩
  · cases made

/-- The signed header recovers the binding used to seal every contest.
    Its ordered list of typed references names exactly the returned parts. -/
theorem finish_part_bindings {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential} {seed : Nonce.Seed}
    {marks : List (List Nat)} {d : Reviewed a.snapshot Audit.work}
    {token : Token} {w : Void IO.RealWorld} {definition election evidence signature : Bytes}
    {out : Completed}
    (made : AuthenticatedDraft.prepare a seed marks = .ok d)
    (taken : TookReview (a := a) token w d)
    (ok : (finishFrom token definition election evidence signature w).val = .ok out) :
    BallotHeader.binding a.snapshot.binding.amendment out.header = a.snapshot.binding ∧
    out.body.parts.length = a.snapshot.style.contests.length ∧
    out.header.parts.val = (a.snapshot.style.contests.zip out.body.parts).map
      (fun (shape, part) => (shape.id, digest part)) := by
  obtain ⟨_, _, _, _, _, r, p, same, _, rfl⟩ := finish_candidate taken ok
  obtain ⟨binding, refs⟩ := attached_fields p.attached a.snapshot.binding.amendment
  dsimp only
  rw [binding, refs, p.bound.1, same]
  exact prepared_fields (s := a.snapshot) (seed := seed) (marks := marks) made

end SafeVote.Format2.DraftSession

namespace SafeVote.Format2.DraftPresentation
open Profile Cbor DraftBallot ContestProof

/-- The same canonical index locates the displayed option's encrypted
    membership bit and the decoded responses for that bit. Its enclosing
    part is the one referenced by the signed header and returned by finish. -/
theorem Position.submitted_response {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential}
    {i : Nat} {shape : ContestShape} {c : Definition.Contest} {id : Token}
    {request : DraftSelection.Request} {raw : Bytes} {seed : Nonce.Seed}
    (p : Position c id) (accepted : DraftSelection.packet a request = .ok raw)
    {m : DraftChoices.Mapped a raw} (resolved : DraftChoices.resolve a raw = .ok m)
    (row : a.style.ballot.contests[i]? = some shape)
    (active : (AuthenticatedDraft.current v).contests.find?
      (fun t => t.shape.id == shape.id) = some c)
    {d : Reviewed a.snapshot Audit.work}
    (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
    {token : DraftSession.Token} {w : Void IO.RealWorld}
    {definition election evidence signature : Bytes} {out : DraftSession.Completed}
    (taken : DraftSession.TookReview (a := a) token w d)
    (ok : (DraftSession.finishFrom token definition election evidence signature w).val = .ok out) :
    let binding := BallotHeader.binding a.snapshot.binding.amendment out.header
    let ctx : Nonce.Context := ⟨seed, binding.digest, shape.id⟩
    let j := p.index.toUInt64
    let nonce := Nonce.derive .int4096 ctx (.enc j)
    DraftMemory.finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok (PrivateDraft.submission out)) ∧
    out.body.header = BallotHeader.codec.encode out.header ∧ out.header.signature.val = signature ∧
    Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
      (BallotHeader.signingInput 1 code out.header) out.header.signature.val SignedBallot.context = true ∧
    ∃ r part columns proofs limits rows rs,
      request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      out.body.parts[i]? = some part ∧ out.header.parts.val[i]? = some (shape.id, digest part) ∧
      verify shape Audit.work binding.digest a.snapshot.key (digest part) part = .ok () ∧
      BallotPart.bind shape (digest part) part =
        .ok (.array [.text shape.id.val, .array columns, .array proofs, .array limits, .array []]) ∧
      let bit := if id ∈ r.selected.val then 1 else 0
      j.toNat = p.index ∧
      columns[p.index]? = some (ciphertext (int4096.lifted a.snapshot.key nonce.val bit)) ∧
      proofs.mapM readProof = .ok rows ∧ rows[p.index]? = some rs ∧
      ResponseBinding rs shape.bound bit nonce (Nonce.derive .int4096 ctx (.selU j)) (fun k =>
        (Nonce.derive .int4096 ctx (.selC j k), Nonce.derive .int4096 ctx (.selV j k))) := by
  obtain ⟨binding, _, refs⟩ := DraftSession.finish_part_bindings made taken ok
  obtain ⟨_, input, header, parts, _, sig, verified⟩ := DraftSession.finish_bound taken ok
  refine ⟨DraftMemory.finish_exact m made taken ok, header, sig, ?_, ?_⟩
  · rw [input, sig]
    exact verified
  obtain ⟨r, choices, part, found, bit, sealed, present, _⟩ :=
    p.committed accepted resolved row active made
  obtain ⟨draws, proofs, limits, rows, prepared, _, bound, parsed, _, _, selections, _⟩ :=
    sealPart_response_wire sealed
  obtain ⟨rs, _, atRow, index, labels⟩ := selections p.index _ bit
  obtain ⟨draw, atDraw, marked, derived, _⟩ := ContestRandomness.prepare_column prepared bit
  have atPart : out.body.parts[i]? = some part := parts ▸ present
  have paired : (a.snapshot.style.contests.zip out.body.parts)[i]? = some (shape, part) :=
    List.getElem?_zip_eq_some.mpr ⟨row, atPart⟩
  rw [binding]
  refine ⟨r, part, _, proofs, limits, rows, rs, found, atPart, ?_, sealPart_accepted sealed,
    bound, index, ?_, parsed, atRow, labels⟩
  · rw [refs, List.getElem?_map, paired]
    rfl
  · simp only [List.getElem?_map, atDraw, Option.map_some, marked, derived]

end SafeVote.Format2.DraftPresentation
