import SafeVote.Format2.ChoiceBounds
import SafeVote.Format2.PrepareComplete

/-! # Aggregate sealed bytes for a reviewed named ballot

Each aligned choice row accounts for one sealed part. The private wire
bounds the row count and the authenticated draft bounds the total columns.
Part framing and the signed header are separate from these payloads. -/

namespace SafeVote.Format2.DraftChoices
open Profile

private theorem Aligned.sealed_size {e : Definition.Election} {shapes : List ContestShape}
    {choices : List Selection} {rows : List (List Nat)} {parts : List Bytes}
    {ballot : Digest} {key : Nat} {seed : Nonce.Seed}
    (aligned : Aligned e shapes choices rows)
    (binary : ∀ c ∈ shapes, c.bound = 1)
    (made : (shapes.zip rows).mapM (fun (c, marks) =>
      ContestProof.sealPart c Audit.work ballot key seed marks) = .ok parts) :
    parts.length = choices.length ∧
    (parts.map ByteArray.size).sum ≤ 127 * parts.length + 1333 * (shapes.map (·.columns)).sum ∧
    ∀ b ∈ parts, 0 < b.size := by
  induction aligned generalizing parts with
  | nil =>
    cases made
    simp
  | cons _ _ _ _ _ _ _ ih =>
    rw [List.zip_cons_cons, List.mapM_cons] at made
    obtain ⟨part, sealed, next⟩ := Checked.bind_ok.mp made
    obtain ⟨tail, rest, done⟩ := Checked.bind_ok.mp next
    cases done
    obtain ⟨positive, small⟩ := ContestProof.built_bytes_binary (binary _ List.mem_cons_self) sealed
    obtain ⟨length, bound, nonempty⟩ := ih (fun _ h => binary _ (List.mem_cons_of_mem _ h)) rest
    refine ⟨congrArg Nat.succ length, ?_, List.forall_mem_cons.mpr ⟨positive, nonempty⟩⟩
    simp only [List.map_cons, List.length_cons, List.sum_cons]
    omega

/-- The exact prepared payloads occupy at most 127 bytes per contest
    plus 1,333 bytes per column, including each required limit proof. -/
theorem Mapped.parts_size {pin code handle : Digest} {x : AdmissionWire.Input}
    {credential raw : Bytes} {v : AdmissionReport.Checked .test pin code x false}
    {a : AuthenticatedDraft.Authorized v handle credential}
    (m : Mapped a raw) {seed : Nonce.Seed} {d : DraftBallot.Reviewed a.snapshot Audit.work}
    (made : AuthenticatedDraft.prepare a seed m.marks = .ok d) :
    (1 ≤ d.val.parts.length ∧ d.val.parts.length ≤ 256) ∧
    (d.val.parts.map ByteArray.size).sum ≤ 2762496 ∧ ∀ b ∈ d.val.parts, 0 < b.size := by
  have cap : Audit.work.maxColumns.toNat ≤ 2048 := by decide
  have pipeline := DraftBallot.prepare_result a.snapshot Audit.work seed m.marks cap
  unfold AuthenticatedDraft.prepare at made
  rw [made] at pipeline
  obtain ⟨u, ready, rest⟩ := Checked.bind_ok.mp pipeline.symm
  obtain ⟨_, _, sealed⟩ := Checked.bind_ok.mp rest
  have binary := (Definition.parse_marks v.timeline.view.current.checked.parsed).2 a.style a.listed
  obtain ⟨length, size, nonempty⟩ := m.aligned.sealed_size binary sealed
  rw [ChoiceWire.Input.choices, List.length_map] at length
  have count := m.input.contests.property
  refine ⟨length.symm ▸ count, Nat.le_trans size ?_, nonempty⟩
  cases u
  unfold DraftBallot.allowed at ready
  split at ready
  · iterate 5 obtain ⟨_, _, ready⟩ := Checked.bind_ok.mp ready
    simp [require] at ready
    have columns : (a.style.ballot.contests.map (·.columns)).sum ≤ 2048 :=
      Nat.le_trans ready.2.1 cap
    omega
  · cases ready

end SafeVote.Format2.DraftChoices
