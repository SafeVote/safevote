import SafeVote.Format2.DraftBallot
import SafeVote.Format2.HeaderSize
import SafeVote.Format2.SealComplete
import SafeVote.Profile.Checked

/-! # Completeness of the ordered draft self-check

An admitted style and a complete row list determine the sequence of calls
to the sealer. If all those calls succeed under the draft column cap,
the unsigned header fits and the public check accepts all parts together.
No successful verification or reviewed draft is assumed. -/

namespace SafeVote.Format2.DraftBallot
open Profile ContestProof

variable {s : Snapshot} {budget : ContestRandomness.Budget} {seed : Nonce.Seed}
    {marks : List (List Nat)} {parts : List Bytes}

private theorem style_bounds (ok : allowed s budget = .ok ()) :
    s.binding.styleId = s.style.id ∧ 1 ≤ s.style.contests.length ∧
    s.style.contests.length ≤ headerLimit ∧
    (s.style.contests.map (·.columns)).sum ≤ budget.maxColumns.toNat := by
  unfold allowed at ok
  split at ok
  · iterate 4 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, style, cap⟩ := Profile.Checked.bind_ok.mp ok
    simp [require] at style cap
    exact ⟨Subtype.ext style.1, List.length_pos_iff.mpr style.2, cap.1, cap.2.1⟩
  · cases ok

private def refs (shapes : List ContestShape) (parts : List Bytes) :=
  (shapes.zip parts).map fun (shape, raw) => (shape.id, digest raw)

private def verifyAll (budget : ContestRandomness.Budget) (hb : Digest) (key : Nat)
    (shapes : List ContestShape) (parts : List Bytes) : Check Unit := do
  for shape in shapes, ref in refs shapes parts, part in parts do
    verify shape budget hb key ref.2 part

private theorem ordered {shapes : List ContestShape} {hb : Digest} {key : Nat}
    (length : marks.length = shapes.length)
    (made : (shapes.zip marks).mapM (fun (shape, choices) =>
      sealPart shape budget hb key seed choices) = .ok parts) :
    parts.length = shapes.length ∧
    (refs shapes parts).map Prod.fst = shapes.map (·.id) ∧
    verifyAll budget hb key shapes parts = .ok () := by
  induction shapes generalizing marks parts with
  | nil =>
    simp only [List.zip_nil_left] at made
    cases made
    exact ⟨rfl, rfl, rfl⟩
  | cons shape rest ih =>
    cases marks with
    | nil => simp at length
    | cons m ms =>
      rw [List.zip_cons_cons, List.mapM_cons] at made
      obtain ⟨part, sealed, next⟩ := Profile.Checked.bind_ok.mp made
      obtain ⟨ps, remain, done⟩ := Profile.Checked.bind_ok.mp next
      cases done
      obtain ⟨len, ids, tail⟩ := ih (marks := ms) (by simpa using length) remain
      refine ⟨by simp [len], ?_, ?_⟩
      · exact congrArg (List.cons shape.id) ids
      · have yes := sealPart_accepted sealed
        simp only [verifyAll, refs, List.zip_cons_cons, List.map_cons, List.forIn_cons] at tail ⊢
        obtain ⟨state, ran, _⟩ := Profile.Checked.bind_ok.mp tail
        refine Profile.Checked.bind_ok.mpr ⟨state, ?_, rfl⟩
        refine Profile.Checked.bind_ok.mpr ⟨.yield (refs rest ps, ps), ?_, ran⟩
        exact Profile.Checked.bind_ok.mpr ⟨(), yes, rfl⟩

private theorem contest_count_le_columns (shapes : List ContestShape)
    (positive : ∀ c ∈ shapes, 0 < c.columns) :
    shapes.length ≤ (shapes.map (·.columns)).sum := by
  induction shapes with
  | nil => exact Nat.le_refl 0
  | cons x xs ih =>
    have head := positive x (by simp)
    have rest := ih fun y hy => positive y (List.mem_cons_of_mem x hy)
    simp only [List.length_cons, List.map_cons, List.sum_cons]
    omega

/-- Under the draft workload cap, the public self-check accepts the
    complete ballot once all individual contests seal. Equal list lengths
    are checked independently so that zip cannot drop an extra row. -/
theorem prepare_from_seals
    (cap : budget.maxColumns.toNat ≤ 2048)
    (ready : allowed s budget = .ok ())
    (length : marks.length = s.style.contests.length)
    (made : (s.style.contests.zip marks).mapM (fun (shape, choices) =>
      sealPart shape budget s.binding.digest s.key seed choices) = .ok parts) :
    ∃ d, prepare s budget seed marks = .ok d ∧ d.val.parts = parts ∧
      d.val.header.parts.val = (s.style.contests.zip parts).map (fun (c, raw) => (c.id, digest raw)) ∧
      d.val.header.parts.val.length ≤ 2048 := by
  obtain ⟨style, first, last, columns⟩ := style_bounds ready
  have positive : ∀ c ∈ s.style.contests, 0 < c.columns := by
    intro c hc
    obtain ⟨i, hi, rfl⟩ := List.getElem_of_mem hc
    have hm : i < marks.length := by omega
    have row : (s.style.contests.zip marks)[i]? = some (s.style.contests[i], marks[i]) :=
      List.getElem?_zip_eq_some.mpr ⟨List.getElem?_eq_getElem hi, List.getElem?_eq_getElem hm⟩
    obtain ⟨_, _, sealed⟩ := (traversal made).2 row
    exact (sealPart_bounds sealed).2.1
  have small := Nat.le_trans (contest_count_le_columns _ positive) (Nat.le_trans columns cap)
  obtain ⟨len, ids, checked⟩ := ordered length made
  have count := congrArg List.length ids
  simp only [List.length_map] at count
  have href : 1 ≤ (refs s.style.contests parts).length ∧
      (refs s.style.contests parts).length ≤ headerLimit := by rwa [count, and_iff_right first]
  let header : BallotHeader := ⟨s.binding.handle, s.binding.credentialId, s.state,
    s.binding.revision, s.binding.styleId, ⟨refs s.style.contests parts, href⟩,
    ⟨.empty, by decide⟩⟩
  have matched : BallotPart.checkStyle s.style header = .ok () := by
    unfold BallotPart.checkStyle
    apply ite_eq_left
    exact ⟨style, ids⟩
  have binding : (BallotHeader.binding s.binding.amendment header).digest = s.binding.digest := rfl
  have n : header.parts.val.length ≤ 2048 := count.symm ▸ small
  have size := BallotHeader.unsigned_fits header rfl n
  have result : checkParts s budget header parts = .ok () := by
    have handle : header.handle = s.binding.handle := rfl
    have state : header.state = s.state := rfl
    have cred : header.credentialId = s.binding.credentialId := rfl
    have rev : header.revision = s.binding.revision := rfl
    simp only [checkParts, ready, require, size, decide_true, ↓reduceIte,
      handle, state, cred, rev, beq_self_eq_true, matched, len, ge_iff_le,
      Nat.le_refl, binding, Bind.bind, Except.bind]
    exact checked
  unfold prepare
  simp only [ready, require, length, beq_self_eq_true, ↓reduceIte, made, Bind.bind, Except.bind]
  unfold refs at href
  simp only [dite_eq_left href]
  refine ⟨⟨⟨header, rfl, parts⟩, result⟩, ?_, rfl, rfl, n⟩
  split
  · rename_i fail
    erw [result] at fail
    cases fail
  · rfl

/-- Every refusal, including its exact code and priority, is determined
    before the public self-check. The executable still runs that check. -/
theorem prepare_result (s : Snapshot) (budget : ContestRandomness.Budget)
    (seed : Nonce.Seed) (marks : List (List Nat)) (cap : budget.maxColumns.toNat ≤ 2048) :
    (prepare s budget seed marks).map (fun d => d.val.parts) = (do
      allowed s budget
      require (marks.length == s.style.contests.length) "ballot.style"
      (s.style.contests.zip marks).mapM fun (shape, choices) =>
        sealPart shape budget s.binding.digest s.key seed choices) := by
  cases ready : allowed s budget with
  | error => simp [prepare, ready, Bind.bind, Except.bind, Except.map]
  | ok u =>
    cases u
    by_cases length : marks.length = s.style.contests.length
    · cases made : (s.style.contests.zip marks).mapM (fun (shape, choices) =>
        sealPart shape budget s.binding.digest s.key seed choices) with
      | error =>
        simp only [prepare, ready, require, length, beq_self_eq_true, ↓reduceIte,
          made, Bind.bind, Except.bind, Except.map]
      | ok parts =>
        obtain ⟨d, prepared, same, _⟩ := prepare_from_seals cap ready length made
        simp only [prepared, require, length, beq_self_eq_true, ↓reduceIte,
          Bind.bind, Except.bind, Except.map, same]
    · simp [prepare, ready, require, length, Bind.bind, Except.bind, Except.map]

/-- Attachment is a transport step. Any nonempty byte string within the
    stated bound fits, and the public contest checks still accept.
    Authenticating that string is a separate admission check. -/
theorem attach_preserves_checks (d : Reviewed s budget)
    (count : d.val.header.parts.val.length ≤ 2048) {signature : Bytes}
    (nonempty : signature.size ≠ 0) (size : signature.size ≤ 65536) :
    ∃ header, withSignature d signature = .ok header ∧
      header.signature.val = signature ∧
      BallotHeader.signingInput s.version s.election header = signingInput d ∧
      checkParts s budget header d.val.parts = .ok () := by
  have small : signature.size ≤ headerLimit := Nat.le_trans size (by decide)
  let header := { d.val.header with signature := ⟨signature, small⟩ }
  have fits := BallotHeader.signature_fits header size count
  have attached : withSignature d signature = .ok header := by
    unfold withSignature
    rw [dite_eq_left small, ite_eq_right nonempty]
    exact ite_eq_left fits
  refine ⟨header, attached, rfl, rfl, ?_⟩
  have old := d.property
  unfold checkParts at old ⊢
  obtain ⟨u, allowed, rest⟩ := Profile.Checked.bind_ok.mp old
  obtain ⟨v, _, checks⟩ := Profile.Checked.bind_ok.mp rest
  exact Profile.Checked.bind_ok.mpr ⟨u, allowed, Profile.Checked.bind_ok.mpr ⟨(), by simp [require, fits], checks⟩⟩

/-- Preparation already establishes the column bound. A nonempty hybrid
    signature or platform assertion within the header budget can be attached
    without changing the reviewed statement or the checked contest parts. -/
theorem prepared_attachment_bounded {d : Reviewed s budget} (cap : budget.maxColumns.toNat ≤ 2048)
    (prepared : prepare s budget seed marks = .ok d)
    {signature : Bytes} (nonempty : signature.size ≠ 0) (size : signature.size ≤ 65536) :
    ∃ header, withSignature d signature = .ok header ∧
      header.signature.val = signature ∧
      BallotHeader.signingInput s.version s.election header = signingInput d ∧
      checkParts s budget header d.val.parts = .ok () := by
  have pipeline := prepare_result s budget seed marks cap
  rw [prepared] at pipeline
  have ok := pipeline.symm
  obtain ⟨u, ready, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, arity, made⟩ := Profile.Checked.bind_ok.mp ok
  cases u
  simp [require] at arity
  obtain ⟨d', same, _, _, count⟩ := prepare_from_seals cap ready arity made
  rw [prepared] at same
  cases same
  exact attach_preserves_checks d count nonempty size

/-- A caller holding a prepared draft does not need a second hypothesis
    on header length to attach a fixed-width composite signature. -/
theorem prepared_attachment {d : Reviewed s budget} (cap : budget.maxColumns.toNat ≤ 2048)
    (prepared : prepare s budget seed marks = .ok d)
    {signature : Bytes} (width : signature.size = 3405) :
    ∃ header, withSignature d signature = .ok header ∧
      header.signature.val = signature ∧
      BallotHeader.signingInput s.version s.election header = signingInput d ∧
      checkParts s budget header d.val.parts = .ok () := by
  exact prepared_attachment_bounded cap prepared (by omega) (by omega)

end SafeVote.Format2.DraftBallot
