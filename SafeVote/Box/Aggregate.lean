import SafeVote.Box.Record

/-! # The aggregate over the whole record

`Board.aggregate` folds the effective map in key order. This file shows that
the result is the column-by-column product of each registered voter's last
admitted envelope, and that the order of admission between voters cannot
change it. -/

namespace SafeVote.Profile

theorem mul_comm (a b : Nat) : mul a b = mul b a := by
  unfold mul
  rw [Nat.mul_comm]

theorem mul_assoc (a b c : Nat) : mul (mul a b) c = mul a (mul b c) := by
  unfold mul
  rw [Nat.mod_mul_mod, Nat.mul_mod_mod, Nat.mul_assoc]

/-- Ciphertext multiplication commutes. This holds for any modulus. -/
theorem Cipher.times_comm (x y : Cipher) : x.times y = y.times x := by
  simp only [Cipher.times, mul_comm x.a, mul_comm x.b]

/-- Ciphertext multiplication is associative. This holds for any modulus. -/
theorem Cipher.times_assoc (x y z : Cipher) : (x.times y).times z = x.times (y.times z) := by
  simp only [Cipher.times, mul_assoc]

end SafeVote.Profile

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire

/-- Column-by-column product of vote vectors, starting from the identity. -/
def combine (width : Nat) (ballots : List (List Cipher)) : List Cipher :=
  ballots.foldl (List.zipWith Cipher.times) (List.replicate width ⟨1, 1⟩)

private theorem zipWith_right_comm (acc x y : List Cipher) :
    List.zipWith Cipher.times (List.zipWith Cipher.times acc x) y =
      List.zipWith Cipher.times (List.zipWith Cipher.times acc y) x := by
  induction acc generalizing x y with
  | nil => simp
  | cons a acc ih =>
    cases x with
    | nil => cases y <;> simp
    | cons b x =>
      cases y with
      | nil => simp
      | cons c y =>
        simp only [List.zipWith_cons_cons, List.cons.injEq]
        exact ⟨by rw [Cipher.times_assoc, Cipher.times_comm b c, ← Cipher.times_assoc], ih x y⟩

/-- The product does not depend on the order of the ballots. -/
theorem combine_perm {width : Nat} {xs ys : List (List Cipher)} (h : xs.Perm ys) :
    combine width xs = combine width ys :=
  h.foldl_eq' (fun x _ y _ acc => zipWith_right_comm acc x y) _

private theorem foldl_column {j : Nat} (vs : List (List Cipher)) (acc : List Cipher) (c : Cipher)
    (hacc : acc[j]? = some c) (hlen : ∀ v ∈ vs, j < v.length) :
    (vs.foldl (List.zipWith Cipher.times) acc)[j]? =
      some ((vs.filterMap (·[j]?)).foldl Cipher.times c) := by
  induction vs generalizing acc c with
  | nil => simpa using hacc
  | cons v vs ih =>
    have hv : j < v.length := hlen v (List.mem_cons_self ..)
    have hvj : v[j]? = some v[j] := List.getElem?_eq_getElem hv
    rw [List.foldl_cons, List.filterMap_cons_some (f := (·[j]?)) hvj, List.foldl_cons]
    apply ih
    · simp [List.getElem?_zipWith, hacc, hvj]
    · exact fun v' hv' => hlen v' (List.mem_cons_of_mem _ hv')

/-- Column `j` of the combined vector is the product of column `j` of every
    ballot, when every ballot has the full width. -/
theorem combine_column {width j : Nat} {vs : List (List Cipher)} (hj : j < width)
    (hlen : ∀ v ∈ vs, v.length = width) :
    (combine width vs)[j]? = some (product (vs.filterMap (·[j]?))) :=
  foldl_column vs _ _ (by simp [hj]) (fun v hv => hlen v hv ▸ hj)

theorem combine_length {width : Nat} {vs : List (List Cipher)}
    (hlen : ∀ v ∈ vs, v.length = width) : (combine width vs).length = width := by
  unfold combine
  suffices h : ∀ acc : List Cipher, acc.length = width →
      (vs.foldl (List.zipWith Cipher.times) acc).length = width from h _ (by simp)
  induction vs with
  | nil => exact fun acc h => h
  | cons v vs ih =>
    intro acc hacc
    rw [List.foldl_cons]
    apply ih (fun v' hv' => hlen v' (List.mem_cons_of_mem _ hv'))
    rw [List.length_zipWith, hacc, hlen v (List.mem_cons_self ..), Nat.min_self]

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
