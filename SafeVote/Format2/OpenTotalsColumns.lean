import SafeVote.Format2.OpenTotals

/-! The opened marks alone determine the columns of every successful recount.
No signed open-count body, sum-path result or cross-check is assumed. -/
namespace SafeVote.Format2.OpenTotals
open Profile

/-- A public report's mark at one contest position and one column. A successful recount
has already checked that the selected contest and all its declared columns are present. -/
def reportedMark (index : Nat) (b : BallotsRow.Opened) (j : Nat) : Nat :=
  ((b.marks.val[index]?.bind fun ms => ms.val[j]?).getD 0).toNat

private def chunkSum (index : Nat) (c : BallotsRow.Body) (j : Nat) : Nat :=
  (c.ballots.val.map fun b => reportedMark index b j).sum

private def unitSum (u : Contribution) (j : Nat) : Nat :=
  (u.chunks.toList.map fun c => chunkSum u.index c j).sum

def columnSum (units : List Contribution) (j : Nat) : Nat :=
  (units.map fun u => unitSum u j).sum

private def Adds (width : Nat) (start stop : State) (sum : Nat → Nat) : Prop :=
  stop.columns.length = width ∧ ∀ j < width,
    stop.columns[j]?.getD 0 = start.columns[j]?.getD 0 + sum j

private theorem ballot_adds (s out : State) (u : Contribution) (b : BallotsRow.Opened)
    (width : Nat) (hs : s.columns.length = width) (hu : u.width = width)
    (ok : addBallot s u b = .ok out) : Adds width s out (reportedMark u.index b) := by
  unfold addBallot at ok
  split at ok
  · rename_i ms found
    obtain ⟨_, checked, ok⟩ := Checked.bind_ok.mp ok
    have hm : ms.val.length = width := (eq_of_beq (Checked.require_ok.mp checked)).trans hu
    obtain ⟨_, _, finished⟩ := Checked.bind_ok.mp ok
    cases Checked.pure_ok.mp finished
    constructor
    · simp [List.length_zipWith, hs, hm]
    · intro j hj
      have hj₁ : j < s.columns.length := hs ▸ hj
      have hj₂ : j < ms.val.length := hm ▸ hj
      simp only [List.getElem?_zipWith, reportedMark, found, Option.bind_some,
        List.getElem?_eq_getElem hj₁, List.getElem?_eq_getElem hj₂, Option.getD_some]
  · contradiction

private theorem loop_adds {α : Type} {width : Nat} (weight : α → Nat → Nat)
    {visit : α → State → Check (ForInStep State)}
    (body : ∀ x s r, s.columns.length = width → visit x s = .ok r →
      ∃ out, r = .yield out ∧ Adds width s out (weight x))
    (xs : List α) (s out : State) (hs : s.columns.length = width)
    (ok : forIn xs s visit = .ok out) :
    Adds width s out (fun j => (xs.map fun x => weight x j).sum) := by
  induction xs generalizing s with
  | nil =>
    rw [List.forIn_nil, Checked.pure_ok] at ok
    subst out
    exact ⟨hs, by simp⟩
  | cons x xs ih =>
    rw [List.forIn_cons, Checked.bind_ok] at ok
    obtain ⟨r, first, rest⟩ := ok
    obtain ⟨next, rfl, hnext, added⟩ := body x s r hs first
    obtain ⟨hout, more⟩ := ih next hnext rest
    refine ⟨hout, fun j hj => ?_⟩
    simp only [List.map_cons, List.sum_cons, more j hj, added j hj, Nat.add_assoc]

private def visitChunk (u : Contribution) (chunk : BallotsRow.Body) (s : State) :
    Check (ForInStep State) := do
  let stop ← forIn chunk.ballots.val s fun b a => do return .yield (← addBallot a u b)
  return .yield stop

private theorem chunk_adds (width : Nat) (u : Contribution) (hu : u.width = width)
    (c : BallotsRow.Body) (s : State) (r : ForInStep State) (hs : s.columns.length = width)
    (ok : visitChunk u c s = .ok r) :
    ∃ out, r = .yield out ∧ Adds width s out (chunkSum u.index c) := by
  obtain ⟨out, checked, finish⟩ := Checked.bind_ok.mp ok
  refine ⟨out, (Checked.pure_ok.mp finish).symm, ?_⟩
  apply loop_adds (fun b => reportedMark u.index b) _ _ _ _ hs checked
  intro b a r ha done
  obtain ⟨new, took, yielded⟩ := Checked.bind_ok.mp done
  exact ⟨new, (Checked.pure_ok.mp yielded).symm, ballot_adds _ _ _ _ _ ha hu took⟩

theorem recompute_columns {width : Nat} {units : List Contribution} {t : Totals}
    (ok : recompute width units = .ok t) :
    t.columns.length = width ∧ ∀ j < width, t.columns[j]?.getD 0 = columnSum units j := by
  unfold recompute at ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨stop, loop, finish⟩ := Checked.bind_ok.mp ok
  cases Checked.pure_ok.mp finish
  have result : Adds width ⟨List.replicate width 0, {}⟩ stop (columnSum units) := by
    apply loop_adds unitSum _ units _ _ (by simp) loop
    intro u s r hs worked
    obtain ⟨_, hw, after⟩ := Checked.bind_ok.mp worked
    have hu : u.width = width := eq_of_beq (Checked.require_ok.mp hw)
    have chunks : ((do
        let out ← forIn u.chunks s (visitChunk u)
        pure (.yield out)) : Check (ForInStep State)) = .ok r →
        ∃ out, r = .yield out ∧ Adds width s out (unitSum u) := by
      intro read
      rw [← Array.forIn_toList] at read
      obtain ⟨endState, all, yielded⟩ := Checked.bind_ok.mp read
      exact ⟨endState, (Checked.pure_ok.mp yielded).symm, loop_adds _ (chunk_adds width u hu) _ _ _ hs all⟩
    split at after
    · obtain ⟨_, _, inn⟩ := Checked.bind_ok.mp after
      exact chunks inn
    · exact chunks after
  obtain ⟨size, values⟩ := result
  refine ⟨size, fun j hj => ?_⟩
  simpa [List.getElem?_replicate, hj] using values j hj

/-- An empty set of contributing units gives a full-width vector of zeroes. -/
theorem recompute_empty {width : Nat} {t : Totals} (ok : recompute width [] = .ok t) :
    t.columns = List.replicate width 0 := by
  obtain ⟨size, columns⟩ := recompute_columns ok
  apply List.ext_getElem (by simpa using size)
  intro j hj _
  have equal := columns j (size ▸ hj)
  simpa only [List.getElem?_eq_getElem hj, Option.getD_some, columnSum, List.map_nil,
    List.sum_nil, List.getElem_replicate] using equal

end SafeVote.Format2.OpenTotals
