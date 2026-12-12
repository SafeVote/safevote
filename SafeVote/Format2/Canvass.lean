import SafeVote.Format2.Audit

/-! # Selection for the public-tag profile, §8.3

The lifecycle reader supplies the authenticated rows in log order and
one final account state for each registration. Neither a sort on revision
nor a mutable flag on the last ballot can implement the rejection fallback. -/

namespace SafeVote.Format2.Canvass
open Profile

structure Ballot where
  handle : Bytes
  tracker : Bytes
  position : Nat
  deriving DecidableEq

structure Ruling where
  handle : Bytes
  tracker : Option Bytes
  status : String
  reason : String
  deriving DecidableEq

/-- A direct specification in forward order, including the suffix that
    rules out any later qualifying item. -/
def Last (p : α → Bool) (xs : List α) (x : α) : Prop :=
  p x ∧ ∃ before after, xs = before ++ x :: after ∧ ∀ y ∈ after, !p y

theorem last_iff {p : α → Bool} {xs : List α} {x : α} :
    xs.reverse.find? p = some x ↔ Last p xs x := by
  rw [List.find?_eq_some_iff_append]
  constructor
  · rintro ⟨yes, a, b, eq, no⟩
    refine ⟨yes, b.reverse, a.reverse, ?_, by simpa using no⟩
    simpa [List.reverse_cons, List.append_assoc] using congrArg List.reverse eq
  · rintro ⟨yes, a, b, eq, no⟩
    exact ⟨yes, b.reverse, a.reverse, by simp [eq, List.reverse_cons, List.append_assoc],
      by simpa using no⟩

def matchesTarget (handle : Bytes) (tracker : Option Bytes) (d : Ruling) : Bool :=
  d.handle == handle && d.tracker == tracker

def effective (ds : List Ruling) (handle : Bytes) (tracker : Option Bytes) :=
  ds.reverse.find? (matchesTarget handle tracker)

theorem effective_iff {ds : List Ruling} {h : Bytes} {t : Option Bytes} {d : Ruling} :
    effective ds h t = some d ↔ Last (matchesTarget h t) ds d := last_iff

def allowed (reviewed : Bool) (ds : List Ruling) (b : Ballot) : Bool :=
  match effective ds b.handle (some b.tracker) with
  | none => !reviewed
  | some d => d.status == "accepted" || d.status == "cured"

def eligible (reviewed : Bool) (ds : List Ruling) (cutoff : Bytes → Option UInt64)
    (b : Ballot) : Bool :=
  (cutoff b.handle).all (fun i => i.toNat ≤ b.position) &&
    (effective ds b.handle none).all (fun d => d.status != "not-counted") &&
    allowed reviewed ds b

/-- Compute eligibility once per ballot. Emit at most one result per roll
    slot, in roll order, even if two styles display their choices differently. -/
def select (handles : List Bytes) (eligibleForCount : Ballot → Bool)
    (ballots : List Ballot) : List Ballot :=
  let latest := (ballots.filter eligibleForCount).reverse
  handles.filterMap fun h => latest.find? (fun b => b.handle == h)

private abbrev Latest := Std.TreeMap Bytes Ballot

private def recordEligible (p : Ballot → Bool) (seen : Latest) (b : Ballot) : Latest :=
  if p b then seen.insert b.handle b else seen

private theorem fold_lookup (p : Ballot → Bool) (bs : List Ballot) (h : Bytes) (seen : Latest) :
    (bs.foldl (recordEligible p) seen)[h]? =
      ((bs.filter p).reverse.find? (fun b => b.handle == h)).orElse (fun _ => seen[h]?) := by
  induction bs generalizing seen with
  | nil => simp
  | cons b bs ih =>
    rw [List.foldl_cons, ih]
    by_cases ok : p b
    · simp only [List.filter_cons_of_pos ok, List.reverse_cons, List.find?_append]
      cases (bs.filter p).reverse.find? (fun a => a.handle == h) with
      | some a => rfl
      | none =>
        by_cases same : b.handle = h <;>
          simp [recordEligible, ok, Std.TreeMap.getElem?_insert, same]
    · simp [List.filter_cons_of_neg ok, recordEligible, ok]

/-- One pass over the ballots retains the last eligible entry per handle.
    Looking it up once per roll slot preserves the published roster order. -/
def selectIndexed (handles : List Bytes) (p : Ballot → Bool) (ballots : List Ballot) : List Ballot :=
  let latest := ballots.foldl (recordEligible p) (∅ : Latest)
  handles.filterMap fun h => latest[h]?

@[csimp] theorem select_eq_selectIndexed : select = selectIndexed := by
  funext handles p ballots
  simp [select, selectIndexed, fold_lookup]

theorem counted_iff_last {hs : List Bytes} {p : Ballot → Bool} {bs : List Ballot} {b : Ballot} :
    b ∈ select hs p bs ↔ b.handle ∈ hs ∧ Last (fun a => a.handle == b.handle) (bs.filter p) b := by
  simp only [select, List.mem_filterMap, last_iff]
  constructor
  · rintro ⟨h, mem, ok⟩
    have eq : b.handle = h := eq_of_beq ok.1
    subst h
    exact ⟨mem,ok⟩
  · rintro ⟨mem,ok⟩
    exact ⟨b.handle,mem,ok⟩

theorem counted_selected {hs : List Bytes} {p : Ballot → Bool} {bs : List Ballot} {b : Ballot}
    (hb : b ∈ select hs p bs) : b ∈ bs ∧ p b := by
  have last := (counted_iff_last.mp hb).2
  obtain ⟨_, a, z, eq, _⟩ := last
  exact List.mem_filter.mp (show b ∈ bs.filter p by rw [eq]; simp)

theorem unique {hs : List Bytes} {p : Ballot → Bool} {bs : List Ballot} {a b : Ballot}
    (ha : a ∈ select hs p bs) (hb : b ∈ select hs p bs) (same : a.handle = b.handle) :
    a = b := by
  have x := last_iff.mpr (counted_iff_last.mp ha).2
  have y := last_iff.mpr (counted_iff_last.mp hb).2
  rw [same] at x
  exact Option.some.inj (x.symm.trans y)

theorem ordered (hs : List Bytes) (p : Ballot → Bool) (bs : List Ballot) :
    ((select hs p bs).map Ballot.handle).Sublist hs := by
  induction hs with
  | nil => simp [select]
  | cons h hs ih =>
    unfold select at *
    simp only [List.filterMap_cons]
    split
    · exact .cons _ ih
    · rename_i b eq
      have same : b.handle = h := eq_of_beq (List.find?_some (p := fun a : Ballot => a.handle == h) eq)
      rw [List.map_cons, same]
      exact .cons_cons _ ih

/-- For position-ordered input, the last eligible ballot for each handle
    has the greatest log position. The output list is in roster order. -/
theorem select_latest {hs : List Bytes} {eligibleForCount : Ballot → Bool} {bs : List Ballot}
    (sorted : bs.Pairwise (fun a b => a.position < b.position)) {b c : Ballot}
    (selected : b ∈ select hs eligibleForCount bs) (candidate : c ∈ bs)
    (eligible : eligibleForCount c = true) (sameHandle : c.handle = b.handle) :
    c = b ∨ c.position < b.position := by
  obtain ⟨_, _, before, after, split, last⟩ := counted_iff_last.mp selected
  have inside := List.mem_filter.mpr (And.intro candidate eligible)
  have ordered := sorted.filter eligibleForCount
  rw [split] at inside ordered
  rcases List.mem_append.mp inside with earlier | tail
  · exact .inr ((List.pairwise_append.mp ordered).2.2 c earlier b (.head _))
  rcases List.mem_cons.mp tail with eq | later
  · exact .inl eq
  have no := last c later
  simp [sameHandle] at no

/-- Characterize the selector using only membership, eligibility and log positions. -/
theorem select_iff_greatest {hs : List Bytes} {eligibleForCount : Ballot → Bool}
    {bs : List Ballot} (sorted : bs.Pairwise (fun a b => a.position < b.position)) (b : Ballot) :
    b ∈ select hs eligibleForCount bs ↔ b.handle ∈ hs ∧ b ∈ bs ∧ eligibleForCount b ∧
      ∀ c ∈ bs, eligibleForCount c → c.handle = b.handle → c.position ≤ b.position := by
  constructor
  · intro selected
    obtain ⟨inside, ok⟩ := counted_selected selected
    refine ⟨(counted_iff_last.mp selected).1, inside, ok, ?_⟩
    intro c member eligible same
    rcases select_latest sorted selected member eligible same with rfl | earlier
    · exact Nat.le_refl _
    · exact Nat.le_of_lt earlier
  · rintro ⟨listed, inside, ok, greatest⟩
    obtain ⟨before, after, split⟩ := List.append_of_mem
      (List.mem_filter.mpr (And.intro inside ok))
    refine counted_iff_last.mpr ⟨listed, by simp, before, after, split, ?_⟩
    intro c later
    have ordered := sorted.filter eligibleForCount
    rw [split] at ordered
    have lt := (List.pairwise_cons.mp (List.pairwise_append.mp ordered).2.1).1 c later
    have member : c ∈ bs.filter eligibleForCount := by rw [split]; simp [later]
    obtain ⟨present, eligible⟩ := List.mem_filter.mp member
    have different : c.handle ≠ b.handle := fun same =>
      Nat.not_le_of_lt lt (greatest c present eligible same)
    simp [different]

end SafeVote.Format2.Canvass
