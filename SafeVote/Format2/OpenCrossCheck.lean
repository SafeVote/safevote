import SafeVote.Format2.Tally

/-! # Open count and homomorphic count agreement (§10.3)

The caller supplies both authenticated results for the same contest. Sum every
group's signed totals in the published column order. An empty partition sums
to zero in each open column. -/
namespace SafeVote.Format2.OpenCrossCheck
open Profile

private abbrev Group := SumGroups.Group × List Nat

/-- All groups share the open count's exact width. Each open total equals the
    sum over every group, including groups with a zero in that column. -/
structure Checked (totals : List Nat) (sum : Tally.Result) : Prop where
  widths : ∀ g ∈ sum.groups, g.2.length = totals.length
  column : ∀ (i : Nat) (hi : i < totals.length),
    totals[i] = (sum.groups.map (fun g => g.2[i]?.getD 0)).sum

private def addGroups (start : List Nat) (groups : List Group) : List Nat :=
  groups.foldl (fun acc g => List.zipWith Nat.add acc g.2) start

private theorem column_addGroups (start : List Nat) (groups : List Group)
    (widths : ∀ g ∈ groups, g.2.length = start.length) (i : Nat) (hi : i < start.length) :
    (addGroups start groups)[i]?.getD 0 =
      start[i] + (groups.map (fun g => g.2[i]?.getD 0)).sum := by
  induction groups generalizing start with
  | nil => simp [addGroups, List.getElem?_eq_getElem hi]
  | cons g gs ih =>
    have same := widths g (by simp)
    let next := List.zipWith Nat.add start g.2
    have length : next.length = start.length := by simp [next, same]
    have hi' : i < next.length := length ▸ hi
    have later : ∀ h ∈ gs, h.2.length = next.length :=
      fun h hh => length ▸ widths h (by simp [hh])
    change (addGroups next gs)[i]?.getD 0 = _
    rw [ih next later hi']
    have hg : i < g.2.length := same ▸ hi
    simp [next, List.getElem_zipWith, List.getElem?_eq_getElem hg, Nat.add_assoc]

private theorem length_addGroups (start : List Nat) (groups : List Group)
    (widths : ∀ g ∈ groups, g.2.length = start.length) :
    (addGroups start groups).length = start.length := by
  induction groups generalizing start with
  | nil => rfl
  | cons g gs ih =>
    let next := List.zipWith Nat.add start g.2
    have length : next.length = start.length := by simp [next, widths g (by simp)]
    have later : ∀ h ∈ gs, h.2.length = next.length :=
      fun h hh => length ▸ widths h (by simp [hh])
    exact (ih next later).trans length

/-- Width checks precede addition so zipWith cannot drop a signed column. -/
def verify (totals : List Nat) (sum : Tally.Result) : Check (PLift (Checked totals sum)) := do
  if widths : ∀ g ∈ sum.groups, g.2.length = totals.length then
    let start := List.replicate totals.length 0
    if equal : addGroups start sum.groups = totals then
      return ⟨⟨widths, by
        intro i hi
        have hs : i < start.length := by simpa [start] using hi
        have hw : ∀ g ∈ sum.groups, g.2.length = start.length := by simpa [start] using widths
        have col := column_addGroups start sum.groups hw i hs
        simpa [equal, List.getElem?_eq_getElem hi, start] using col⟩⟩
    else throw "tally.cross-check"
  else throw "tally.cross-check"

/-- Every equal-width result with matching public column sums passes. -/
theorem accepted_iff {totals : List Nat} {sum : Tally.Result} :
    (∃ checked, verify totals sum = .ok checked) ↔ Checked totals sum := by
  constructor
  · rintro ⟨checked, _⟩
    exact checked.down
  · intro h
    let start := List.replicate totals.length 0
    have hw : ∀ g ∈ sum.groups, g.2.length = start.length := by simpa [start] using h.widths
    have length : (addGroups start sum.groups).length = totals.length := by
      simpa [start] using length_addGroups start sum.groups hw
    have eq : addGroups start sum.groups = totals := by
      apply List.ext_getElem length
      intro i hi hj
      have hs : i < start.length := by simpa [start] using hj
      have col := column_addGroups start sum.groups hw i hs
      simpa [start, List.getElem?_eq_getElem hi, ← h.column i hj] using col
    refine ⟨⟨h⟩, ?_⟩
    unfold verify
    rw [dite_eq_left h.widths]
    exact dite_eq_left eq

end SafeVote.Format2.OpenCrossCheck
