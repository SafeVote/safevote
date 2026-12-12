import SafeVote.Format2.PresentedMarks

/-! # Mark bounds before sealing a named ballot -/

namespace SafeVote.Format2.DraftChoices
open Profile Cbor

variable {e : Definition.Election} {shapes : List ContestShape}
  {choices : List Selection} {rows : List (List Nat)}
  {i : Nat} {shape : ContestShape} {marks : List Nat}

theorem Aligned.length (ok : Aligned e shapes choices rows) :
    rows.length = shapes.length := by
  induction ok with
  | nil => rfl
  | cons _ _ _ _ _ _ _ ih => exact congrArg Nat.succ ih

theorem Aligned.row (ok : Aligned e shapes choices rows)
    (canonical : ∀ c ∈ e.contests, c.canonical.Nodup)
    (atShape : shapes[i]? = some shape) (atMarks : rows[i]? = some marks) :
    marks.length = shape.columns ∧ (∀ m ∈ marks, m ≤ 1) ∧
    ∃ selected, choices[i]? = some (shape.id, selected) ∧
      marks.sum = selected.length ∧ selected.length ≤ shape.votesAllowed := by
  induction ok generalizing i with
  | nil => simp at atShape
  | cons c declared width unique known allowed tail ih =>
    cases i with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at atShape atMarks
      subst shape
      subst marks
      refine ⟨by simpa [columns_eq] using width, ?_, _, rfl,
        columns_sum (canonical c (List.mem_of_find?_eq_some declared)) unique known, allowed⟩
      intro m hm
      rw [columns_eq] at hm
      obtain ⟨_, _, rfl⟩ := List.mem_map.mp hm
      split <;> decide
    | succ j => exact ih (i := j) atShape atMarks

theorem Aligned.valid (ok : Aligned e shapes choices rows)
    (canonical : ∀ c ∈ e.contests, c.canonical.Nodup)
    (atShape : shapes[i]? = some shape) (atMarks : rows[i]? = some marks)
    (positive : 0 < shape.bound) :
    marks.length = shape.columns ∧ (∀ m ∈ marks, m ≤ shape.bound) ∧
      (shape.ranked = false → marks.sum ≤ shape.votesAllowed) := by
  obtain ⟨width, bits, _, _, count, limit⟩ := ok.row canonical atShape atMarks
  exact ⟨width, fun m hm => Nat.le_trans (bits m hm) positive, fun _ => count ▸ limit⟩

variable {pin code handle : Digest} {x : AdmissionWire.Input} {credential raw : Bytes}
    {v : AdmissionReport.Checked .test pin code x false}
    {a : AuthenticatedDraft.Authorized v handle credential}

/-- Each output row has one column per canonical option, with exactly the
    number of ones specified by the decoded choices at that index. -/
theorem Mapped.row (m : Mapped a raw)
    (atShape : a.snapshot.style.contests[i]? = some shape) (atMarks : m.marks[i]? = some marks) :
    marks.length = shape.columns ∧ (∀ n ∈ marks, n ≤ 1) ∧
    ∃ selected, m.input.choices[i]? = some (shape.id, selected) ∧
      marks.sum = selected.length ∧ selected.length ≤ shape.votesAllowed :=
  m.aligned.row (Definition.parse_marks v.timeline.view.current.checked.parsed).1 atShape atMarks

/-- Named rows resolved against the checked current definition meet the
    sealer's mark constraints before drawing randomness or sealing. -/
theorem Mapped.valid (m : Mapped a raw)
    (atShape : a.snapshot.style.contests[i]? = some shape) (atMarks : m.marks[i]? = some marks) :
    marks.length = shape.columns ∧ (∀ n ∈ marks, n ≤ shape.bound) ∧
      (shape.ranked = false → marks.sum ≤ shape.votesAllowed) := by
  obtain ⟨canonical, binary⟩ := Definition.parse_marks v.timeline.view.current.checked.parsed
  have bound := binary a.style a.listed shape (List.mem_of_getElem? atShape)
  exact m.aligned.valid canonical atShape atMarks (by rw [bound]; decide)

/-- The outer length check in DraftBallot.prepare and the two mark guards
    in ContestRandomness.prepare hold on every zipped input, including
    explicit undervotes. This does not assert the other preflight checks
    or success of nonce generation. -/
theorem Mapped.guards (m : Mapped a raw) :
    (m.marks.length == a.snapshot.style.contests.length) = true ∧
      ∀ shape marks, (shape, marks) ∈ a.snapshot.style.contests.zip m.marks →
        (marks.length == shape.columns && marks.all (· ≤ shape.bound)) = true ∧
        (shape.ranked || marks.sum ≤ shape.votesAllowed) = true := by
  refine ⟨beq_iff_eq.mpr m.aligned.length, ?_⟩
  intro shape marks present
  obtain ⟨j, atPair⟩ := List.mem_iff_getElem?.mp present
  obtain ⟨atShape, atMarks⟩ := List.getElem?_zip_eq_some.mp atPair
  obtain ⟨width, bounded, limit⟩ := m.valid atShape atMarks
  refine ⟨Bool.and_eq_true _ _ |>.mpr ⟨beq_iff_eq.mpr width, List.all_eq_true.mpr ?_⟩, ?_⟩
  · exact fun n hn => decide_eq_true (bounded n hn)
  · cases ranked : shape.ranked with
    | true => rfl
    | false => exact decide_eq_true (limit ranked)

end SafeVote.Format2.DraftChoices

namespace SafeVote.Format2.AuthenticatedDraft
open Profile

private theorem mem_le_total {xs : List Nat} {n : Nat} (h : n ∈ xs) : n ≤ xs.sum := by
  induction xs with
  | nil => cases h
  | cons x xs ih =>
    rw [List.sum_cons]
    rcases List.mem_cons.mp h with rfl | rest
    · exact Nat.le_add_right _ _
    · exact Nat.le_trans (ih rest) (Nat.le_add_left _ _)

/-- The checked current definition supplies the contest dimensions. The
    style-wide budget covers each of its members, including an undervote. -/
theorem Authorized.contestFits {pin code : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false}
    {handle : Digest} {credentialBody : Bytes}
    (a : Authorized v handle credentialBody)
    (allowed : DraftBallot.allowed a.snapshot Audit.work = .ok ())
    {shape : ContestShape} (mem : shape ∈ a.snapshot.style.contests) :
    ContestRandomness.Fits shape Audit.work := by
  have shapeOK := (Definition.parse_shapes v.timeline.view.current.checked.parsed).2
    a.style a.listed shape mem
  unfold DraftBallot.allowed at allowed
  split at allowed
  · iterate 5 obtain ⟨_, _, allowed⟩ := Profile.Checked.bind_ok.mp allowed
    simp [require] at allowed
    exact ⟨shapeOK.text, shapeOK.columns, by rw [shapeOK.binary]; decide, shapeOK.positive,
      by simp [shapeOK.unranked],
      Nat.le_trans (mem_le_total (List.mem_map_of_mem (f := ContestShape.columns) mem)) allowed.2.1,
      shapeOK.votesFit,
      Nat.le_trans (Nat.le_add_right _ _) (Nat.le_trans
        (mem_le_total (List.mem_map_of_mem (f := fun c => ContestRandomness.cost c + c.textCiphertexts) mem))
        allowed.2.2),
      by decide⟩
  · cases allowed

end SafeVote.Format2.AuthenticatedDraft
