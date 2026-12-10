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

end SafeVote.Format2.Canvass
