import SafeVote.Format2.OpenTotalsColumns
import SafeVote.Format2.OpenCrossCheck
import SafeVote.Format2.TallySound

/-! The two inputs to the unranked count comparison come from independent
computations. The signed group widths follow from guardian share verification,
before the opened marks are compared to the sums. -/
namespace SafeVote.Format2.OpenBeforeCompare
open Profile

private theorem checkedWidths {params shape start gs outputs}
    (groups : Tally.Groups params shape start gs outputs) :
    ∀ g ∈ gs, g.totals.length = shape.columns := by
  induction groups with
  | nil => simp
  | @cons _ first _ _ _ opened _ ih =>
    intro g mem
    rcases List.mem_cons.mp mem with rfl | later
    · exact opened.elim (fun o => o.width)
    · exact ih _ later

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
  {v : Lifecycle.Checked d code base} {state row}

theorem group_widths (verified : Tally.Verified v state row) :
    ∀ g ∈ (Tally.result verified.signed.body verified.unknown).groups,
      g.2.length = verified.grouped.contest.shape.columns := by
  intro g mem
  obtain ⟨signed, member, rfl⟩ := List.mem_map.mp mem
  exact checkedWidths verified.combined signed member

/-- The signed sum-group widths and the computed open width already agree.
The only remaining test compares the value of each column. -/
private theorem compare_columns (verified : Tally.Verified v state row)
    {t : OpenTotals.Totals} {marks : Nat → Nat}
    (length : t.columns.length = verified.grouped.contest.shape.columns)
    (values : ∀ j, j < verified.grouped.contest.shape.columns → t.columns[j]?.getD 0 = marks j) :
    (∃ checked, OpenCrossCheck.verify t.columns (Tally.result verified.signed.body verified.unknown) =
      .ok checked) ↔ ∀ j, j < verified.grouped.contest.shape.columns →
        marks j = (verified.signed.body.groups.map (fun g => g.totals[j]?.getD 0)).sum := by
  rw [OpenCrossCheck.accepted_iff]
  constructor
  · intro h j hj
    have inList : j < t.columns.length := length ▸ hj
    have value := values j hj
    rw [List.getElem?_eq_getElem inList, Option.getD_some] at value
    simpa only [Tally.result, List.map_map, Function.comp_def] using
      value.symm.trans (h.column j inList)
  · intro equal
    constructor
    · exact fun g hg => (group_widths verified g hg).trans length.symm
    · intro j inList
      have hj := length ▸ inList
      have value := values j hj
      rw [List.getElem?_eq_getElem inList, Option.getD_some] at value
      simpa only [Tally.result, List.map_map, Function.comp_def] using value.trans (equal j hj)

/-- For this verified sum row, the predicate still to check is equality
between the opened marks and the signed group totals in every column. -/
theorem accepted_iff_marks (verified : Tally.Verified v state row)
    {units : List OpenTotals.Contribution} {t : OpenTotals.Totals}
    (computed : OpenTotals.recompute verified.grouped.contest.shape.columns units = .ok t) :
    (∃ checked, OpenCrossCheck.verify t.columns (Tally.result verified.signed.body verified.unknown) =
      .ok checked) ↔ ∀ j < verified.grouped.contest.shape.columns,
      OpenTotals.columnSum units j = (verified.signed.body.groups.map (fun g => g.totals[j]?.getD 0)).sum := by
  obtain ⟨length, values⟩ := OpenTotals.recompute_columns computed
  exact compare_columns verified length values

/-- Locate a result in the already authenticated prefix and match the declared
contest by its ID. This is available before the open-count comparison runs. -/
theorem prefix_accepted_iff {rows : List TallyLog.Row} (signedPrefix : Tally.OrderedPrefix v rows)
    {out : Tally.Result} {index : Nat} (located : signedPrefix.results[index]? = some out)
    {contest : Definition.Contest}
    (declared : d.election.contests.find? (fun c => c.shape.id == out.contest) = some contest)
    {units : List OpenTotals.Contribution} {t : OpenTotals.Totals}
    (computed : OpenTotals.recompute contest.shape.columns units = .ok t) :
    (∃ checked, OpenCrossCheck.verify t.columns out = .ok checked) ↔
      ∀ j < contest.shape.columns, OpenTotals.columnSum units j =
        (out.groups.map (fun g => g.2[j]?.getD 0)).sum := by
  obtain ⟨row, _, verified, rfl⟩ := signedPrefix.checked.atIndex located
  change d.election.contests.find? (fun c => c.shape.id == verified.signed.body.contestId) =
    some contest at declared
  rw [verified.grouped.declared] at declared
  cases Option.some.inj declared
  simpa only [Tally.result, List.map_map, Function.comp_def] using accepted_iff_marks verified computed

/-- With no selected contributions, recomputation produces the full declared
width, a zero in each column and no write-in totals. -/
theorem recompute_empty {width : Nat} (pos : 0 < width) (cap : width ≤ CountRow.maxNodes) :
    OpenTotals.recompute width [] = .ok ⟨List.replicate width 0, []⟩ := by
  simp [OpenTotals.recompute, require, pos, cap]
  simp [bind, Functor.map, Except.map, Except.bind]
  decide +kernel

/-- The count selected from an actual empty roster of opened units. -/
theorem count_empty {a code root keys} (id : Cbor.Token) {width : Nat}
    (pos : 0 < width) (cap : width ≤ CountRow.maxNodes) :
    OpenTotals.count (a := a) (code := code) (root := root) (keys := keys) id width [] =
      .ok ⟨List.replicate width 0, []⟩ := by
  simpa [OpenTotals.count] using recompute_empty pos cap

/-- If the signed sum row has no groups, the empty open result passes
for every column, regardless of the declared width. -/
theorem empty_agrees (verified : Tally.Verified v state row)
    (empty : verified.signed.body.groups = []) :
    ∃ checked, OpenCrossCheck.verify (List.replicate verified.grouped.contest.shape.columns 0)
      (Tally.result verified.signed.body verified.unknown) = .ok checked := by
  apply OpenCrossCheck.accepted_iff.mpr
  constructor <;> simp [Tally.result, empty]

end SafeVote.Format2.OpenBeforeCompare
