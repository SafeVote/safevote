import SafeVote.Format2.PresentedMarks

/-! # From a selected option to the digest in a signing request

This proof follows the outputs of sealPart. It assumes neither that a
hash is injective nor that a successful sealPart encrypts correctly. -/
namespace SafeVote.Format2.DraftBallot
open Profile Cbor

private theorem action_at {α β : Type} {f : α → Check β} {xs : List α} {ys : List β}
    (ok : xs.mapM f = .ok ys) {i : Nat} {x : α} (atIndex : xs[i]? = some x) :
    ∃ y, ys[i]? = some y ∧ f x = .ok y := by
  induction xs generalizing ys i with
  | nil => simp at atIndex
  | cons a rest ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨b, first, more⟩ := Box.bind_ok.mp ok
    obtain ⟨tail, next, final⟩ := Box.bind_ok.mp more
    cases final
    cases i with
    | zero =>
      simp at atIndex
      subst a
      exact ⟨b, rfl, first⟩
    | succ j => exact ih next (i := j) atIndex

variable {s : Snapshot} {budget : ContestRandomness.Budget} {seed : Nonce.Seed}
    {marks : List (List Nat)} {d : Reviewed s budget} {shape : ContestShape} {i : Nat}

/-- The exact bytes supplied for signing include a reference array.
    Each entry is the contest token and the digest of its sealed part. -/
def references (h : BallotHeader) : List Value :=
  h.parts.val.map fun r => .array [.text r.1.val, .bytes r.2.val]

theorem signing_bytes (d : Reviewed s budget) :
    signingInput d = "sv2/id".toUTF8.push 0 ++ encode (.array
      [.bytes s.election.val, .text "ballot-header", .uint s.version, .array
        [.array [.text "public", .bytes d.val.header.handle.val], .bytes d.val.header.credentialId.val,
         .uint d.val.header.state, .uint d.val.header.revision, .text d.val.header.styleId.val,
         .array (references d.val.header)]]) := by rfl

theorem prepared_at (ok : prepare s budget seed marks = .ok d)
    {choices : List Nat} (atRow : (s.style.contests.zip marks)[i]? = some (shape, choices)) :
    ∃ part, ContestProof.sealPart shape budget s.binding.digest s.key seed choices = .ok part ∧
      d.val.parts[i]? = some part ∧
      (references d.val.header)[i]? = some (.array [.text shape.id.val, .bytes (sha part)]) := by
  unfold prepare at ok
  iterate 2 obtain ⟨_, _, ok⟩ := Box.bind_ok.mp ok
  obtain ⟨parts, sealed, ok⟩ := Box.bind_ok.mp ok
  obtain ⟨part, present, produced⟩ := action_at sealed atRow
  have contest := (List.getElem?_zip_eq_some.mp atRow).1
  have zipped : (s.style.contests.zip parts)[i]? = some (shape, part) :=
    List.getElem?_zip_eq_some.mpr ⟨contest, present⟩
  dsimp only at ok
  split at ok
  · split at ok
    · cases ok
    · cases ok
      refine ⟨part, produced, present, ?_⟩
      simp only [references, List.getElem?_map, zipped, Option.map_some]
      rfl
  · cases ok

end SafeVote.Format2.DraftBallot

namespace SafeVote.Format2.DraftPresentation
open Profile Cbor DraftBallot

/-- Under a single authorization, the input bit and the committed output
    belong to the same contest and the same call to the integer sealer. -/
theorem Position.committed {pin code handle : Digest} {x : AdmissionWire.Input}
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
    (prepared : AuthenticatedDraft.prepare a seed m.marks = .ok d) :
    ∃ r choices part, request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      choices[p.index]? = some (if id ∈ r.selected.val then 1 else 0) ∧
      ContestProof.sealPart shape Audit.work a.snapshot.binding.digest a.snapshot.key seed choices =
        .ok part ∧ d.val.parts[i]? = some part ∧
      (references d.val.header)[i]? = some (.array [.text shape.id.val, .bytes (sha part)]) := by
  obtain ⟨_, r, choices, found, paired, bit⟩ := p.interactive accepted resolved row active seed
  obtain ⟨part, produced, present, committed⟩ := prepared_at prepared paired
  exact ⟨r, choices, part, found, bit, produced, present, committed⟩

end SafeVote.Format2.DraftPresentation

namespace SafeVote.Format2.DraftPresentation
open Profile Cbor DraftBallot

/-- In the exact bytes committed for signing, a displayed identifier
    contributes its membership bit at the checked column. The exponent
    comes from the seed and binding at that same, non-wrapping index.
    This states the implemented encryption equation, not its secrecy. -/
theorem Position.encrypted {pin code handle : Digest} {x : AdmissionWire.Input}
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
    (prepared : AuthenticatedDraft.prepare a seed m.marks = .ok d) :
    let nonce := Nonce.derive .int4096 ⟨seed, a.snapshot.binding.digest, shape.id⟩
      (.enc p.index.toUInt64)
    p.index < 2^64 ∧ 0 < nonce.val ∧
    ∃ r columns proofs limits part,
      request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      d.val.parts[i]? = some part ∧
      (references d.val.header)[i]? = some (.array [.text shape.id.val, .bytes (sha part)]) ∧
      part = encode (.array [.text shape.id.val, .array columns, .array proofs, .array limits, .array []]) ∧
      columns[p.index]? = some (ContestProof.ciphertext
        (int4096.lifted a.snapshot.key nonce.val (if id ∈ r.selected.val then 1 else 0))) := by
  obtain ⟨r, choices, part, found, bit, produced, present, committed⟩ :=
    p.committed accepted resolved row active prepared
  obtain ⟨draws, proofs, limits, made, encoded⟩ := ContestProof.sealPart_fields produced
  obtain ⟨draw, atDraw, marked, derived, fits⟩ := ContestRandomness.prepare_column made bit
  refine ⟨fits, derived ▸ draw.nonce_pos, r, _, proofs, limits, part, found, present,
    committed, encoded, ?_⟩
  simp only [List.getElem?_map, atDraw, Option.map_some, marked, derived]

end SafeVote.Format2.DraftPresentation
