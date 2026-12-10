import SafeVote.Box.Record
import SafeVote.Profile.Columns

/-! # The aggregate over the whole record

`Board.aggregate` folds the effective map in key order. This file shows that
the result is the column-by-column product of each registered voter's last
admitted envelope, and that the order of admission between voters cannot
change it. -/

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire
export SafeVote.Profile.Columns (combine combine_perm combine_length combine_column)

/-- The aggregate is the product over the entries of the effective map. -/
theorem aggregate_entries (b : Board) :
    b.aggregate = combine b.e.widths.sum (b.effective.toList.map (·.2.votes)) := by
  rw [Board.aggregate, Std.TreeMap.foldl_eq_foldl_toList, combine, List.foldl_map]

/-- Each registered voter's last admitted envelope, in roll order. A voter with
    no admitted envelope contributes nothing. -/
def lastBallots (keys : List Bytes) (casts : List Admission) : List Envelope :=
  (keys.map num).filterMap fun voter => (ballotsOf voter casts).getLast?

private theorem entries_nodup (m : Effective) : m.toList.Nodup := by
  refine List.nodup_iff_pairwise_ne.mpr (List.Pairwise.imp ?_ Std.TreeMap.distinct_keys_toList)
  intro x y hne heq
  exact hne (heq ▸ Nat.compare_eq_eq.mpr rfl)

section
variable {pin : Bytes} {wanted : Option Json} {header : Json} {rows : List Json} {b : Board}
  {keys : List Bytes} {casts : List Admission}

/-- Every admitted envelope has exactly one ciphertext per tally column. -/
theorem admitted_width (h : Reached pin wanted header rows b keys casts) {c : Admission}
    (hc : c ∈ casts) : c.envelope.votes.length = b.e.widths.sum := by
  obtain ⟨_, ⟨packet, hpacket⟩, _⟩ := admission_checked h hc
  obtain ⟨_, _, _, _, _, _, _, _, _, _, _, _, _, _, hlen⟩ := envelope_ok hpacket
  exact hlen

/-- The effective map holds exactly each registered voter's last admitted
    envelope: the same envelopes, with none missing and none repeated. -/
theorem effective_perm (h : Reached pin wanted header rows b keys casts) :
    (b.effective.toList.map (·.2)).Perm (lastBallots keys casts) := by
  have hlast : ∀ {v : Nat} {a : Envelope}, (ballotsOf v casts).getLast? = some a → a.voter = v :=
    fun ha => (mem_ballotsOf.mp (List.mem_of_getLast? ha)).1
  have hentry : ∀ {x : Nat × Envelope}, x ∈ b.effective.toList →
      (ballotsOf x.1 casts).getLast? = some x.2 := by
    intro x hx
    rw [← effective_is_last h, Std.TreeMap.get?_eq_getElem?]
    exact Std.TreeMap.mem_toList_iff_getElem?_eq_some.mp hx
  refine (List.perm_ext_iff_of_nodup ?_ ?_).mpr ?_
  · refine List.nodup_iff_pairwise_ne.mpr (List.pairwise_map.mpr ?_)
    refine List.Pairwise.imp_of_mem ?_ (List.nodup_iff_pairwise_ne.mp (entries_nodup b.effective))
    intro x y hx hy hne heq
    apply hne
    have hkey : x.1 = y.1 := by rw [← hlast (hentry hx), ← hlast (hentry hy), heq]
    exact Prod.ext hkey heq
  · refine List.nodup_iff_pairwise_ne.mpr (List.Pairwise.filterMap _ ?_ (roll_increasing h))
    intro v v' hlt a ha a' ha' heq
    have := hlast ha
    have := hlast ha'
    subst heq
    omega
  · intro a
    simp only [lastBallots, List.mem_map, List.mem_filterMap]
    constructor
    · rintro ⟨x, hx, rfl⟩
      have hx' := hentry hx
      obtain ⟨hvoter, c, hc, hca⟩ := mem_ballotsOf.mp (List.mem_of_getLast? hx')
      refine ⟨x.1, ?_, hx'⟩
      have := (admission_checked h hc).2.2.2
      rw [hca, hvoter] at this
      exact List.mem_map.mp ((roll_members h x.1).mp this)
    · rintro ⟨v, _, ha⟩
      refine ⟨(v, a), ?_, rfl⟩
      rw [Std.TreeMap.mem_toList_iff_getElem?_eq_some, ← Std.TreeMap.get?_eq_getElem?,
        effective_is_last h]
      exact ha

/-- Turnout is the number of registered voters with at least one admitted
    envelope. -/
theorem turnout_eq (h : Reached pin wanted header rows b keys casts) :
    b.effective.size = (lastBallots keys casts).length := by
  rw [← (effective_perm h).length_eq, List.length_map, Std.TreeMap.length_toList]

/-- The aggregate is the product of exactly one vote vector per voter who
    cast: that voter's last admitted envelope. -/
theorem aggregate_eq (h : Reached pin wanted header rows b keys casts) :
    b.aggregate = combine b.e.widths.sum ((lastBallots keys casts).map (·.votes)) := by
  have hmap : b.effective.toList.map (·.2.votes) =
      (b.effective.toList.map (·.2)).map (·.votes) := by
    rw [List.map_map]
    rfl
  rw [aggregate_entries, hmap]
  exact combine_perm ((effective_perm h).map _)

private theorem lastBallots_width (h : Reached pin wanted header rows b keys casts) :
    ∀ v ∈ (lastBallots keys casts).map (·.votes), v.length = b.e.widths.sum := by
  intro v hv
  obtain ⟨a, ha, rfl⟩ := List.mem_map.mp hv
  obtain ⟨voter, _, hlast⟩ := List.mem_filterMap.mp ha
  obtain ⟨_, c, hc, rfl⟩ := mem_ballotsOf.mp (List.mem_of_getLast? hlast)
  exact admitted_width h hc

/-- The aggregate has one ciphertext per tally column. -/
theorem aggregate_length (h : Reached pin wanted header rows b keys casts) :
    b.aggregate.length = b.e.widths.sum := by
  rw [aggregate_eq h]
  exact combine_length (lastBallots_width h)

/-- Column `j` of the aggregate is the product of column `j` of each registered
    voter's last admitted envelope. Earlier revisions contribute nothing. -/
theorem aggregate_column (h : Reached pin wanted header rows b keys casts) {j : Nat}
    (hj : j < b.e.widths.sum) :
    b.aggregate[j]? = some (product ((lastBallots keys casts).filterMap (·.votes[j]?))) := by
  rw [aggregate_eq h, combine_column hj (lastBallots_width h), List.filterMap_map]
  rfl

end

/-- Two records in which every voter's last admitted envelope is the same have
    the same aggregate, whatever the order of admission between voters. -/
theorem aggregate_order_independent {pin₁ pin₂ : Bytes} {wanted₁ wanted₂ : Option Json}
    {header₁ header₂ : Json} {rows₁ rows₂ : List Json} {b₁ b₂ : Board}
    {keys₁ keys₂ : List Bytes} {casts₁ casts₂ : List Admission}
    (h₁ : Reached pin₁ wanted₁ header₁ rows₁ b₁ keys₁ casts₁)
    (h₂ : Reached pin₂ wanted₂ header₂ rows₂ b₂ keys₂ casts₂)
    (hwidth : b₁.e.widths.sum = b₂.e.widths.sum)
    (hlast : ∀ voter, (ballotsOf voter casts₁).getLast? = (ballotsOf voter casts₂).getLast?) :
    b₁.aggregate = b₂.aggregate := by
  have hperm : b₁.effective.toList.Perm b₂.effective.toList := by
    refine (List.perm_ext_iff_of_nodup (entries_nodup _) (entries_nodup _)).mpr ?_
    intro x
    rw [← Prod.eta x, Std.TreeMap.mem_toList_iff_getElem?_eq_some,
      Std.TreeMap.mem_toList_iff_getElem?_eq_some, ← Std.TreeMap.get?_eq_getElem?,
      ← Std.TreeMap.get?_eq_getElem?, effective_is_last h₁, effective_is_last h₂, hlast]
  rw [aggregate_entries, aggregate_entries, hwidth]
  exact combine_perm (hperm.map _)

end SafeVote.Box
