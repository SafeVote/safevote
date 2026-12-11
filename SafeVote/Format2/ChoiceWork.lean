import SafeVote.Format2.ChoiceBounds

/-! # Comparison budget for an accepted named ballot

One full scan compares each canonical option with every selected name in
its contest. By `Mapped.row` these dimensions are the row length and sum.
The bounds count name comparisons and byte pairs at 65 positions per
comparison. They exclude parsing, key preparation and all other work.
They do not imply constant elapsed time or hide the number of selections. -/

namespace SafeVote.Format2.DraftChoices
open Profile

private theorem Aligned.work {e : Definition.Election} {shapes : List ContestShape}
    {choices : List Selection} {rows : List (List Nat)} (ok : Aligned e shapes choices rows)
    (distinct : ∀ c ∈ e.contests, c.canonical.Nodup)
    (bounded : ∀ s ∈ shapes, s.columns ≤ 1024) :
    (rows.map fun row => row.length * row.sum).sum ≤
      1024 * (choices.map fun choice => choice.2.length).sum := by
  induction ok with
  | nil => simp
  | cons c declared width unique known _ _ ih =>
    have count := columns_sum (distinct c (List.mem_of_find?_eq_some declared)) unique known
    have limit := Nat.le_trans (Nat.le_of_eq width) (bounded _ (List.mem_cons_self ..))
    simp only [List.map_cons, List.sum_cons, count, Nat.mul_add]
    apply Nat.add_le_add _ (ih fun s hs => bounded s (List.mem_cons_of_mem _ hs))
    rw [columns_eq, List.length_map]
    exact Nat.mul_le_mul_right _ limit

variable {pin code handle : Digest} {x : AdmissionWire.Input} {credential raw : Bytes}
    {v : AdmissionReport.Checked .test pin code x false}
    {a : AuthenticatedDraft.Authorized v handle credential}

/-- The signed definition caps the width and the private wire caps each selection list. -/
theorem Mapped.rowWork (m : Mapped a raw) {i : Nat} {shape : ContestShape} {marks : List Nat}
    (atShape : a.snapshot.style.contests[i]? = some shape) (atMarks : m.marks[i]? = some marks) :
    marks.length * marks.sum ≤ 1048576 ∧ 65 * (marks.length * marks.sum) ≤ 68157440 := by
  obtain ⟨width, _, selected, named, count, _⟩ := m.row atShape atMarks
  have cap := Definition.parse_width v.timeline.view.current.checked.parsed
    a.style a.listed shape (List.mem_of_getElem? atShape)
  rw [ChoiceWire.Input.choices, List.getElem?_map] at named
  obtain ⟨contest, _, pair⟩ := Option.map_eq_some_iff.mp named
  have limit : selected.length ≤ 1024 := by
    rw [← show contest.selected.val = selected from congrArg Prod.snd pair]
    exact contest.selected.property.2
  rw [width, count]
  have comparisons := Nat.mul_le_mul cap limit
  exact ⟨comparisons, Nat.mul_le_mul_left 65 comparisons⟩

/-- Charge each selected name only for its own contest's columns. The
    2,048-name limit applies to the whole decoded input, including all rows. -/
theorem Mapped.totalWork (m : Mapped a raw) :
    let comparisons := (m.marks.map fun row => row.length * row.sum).sum
    comparisons ≤ 2097152 ∧ 65 * comparisons ≤ 136314880 := by
  have parsed := v.timeline.view.current.checked.parsed
  have bound := m.aligned.work (Definition.parse_marks parsed).1
    (Definition.parse_width parsed a.style a.listed)
  simp only [ChoiceWire.Input.choices, List.map_map, Function.comp_def] at bound
  have total := Nat.le_trans bound (Nat.mul_le_mul_left 1024 (ChoiceWire.read_ok m.decoded).2.2)
  exact ⟨total, Nat.mul_le_mul_left 65 total⟩

end SafeVote.Format2.DraftChoices
