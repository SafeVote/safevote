import SafeVote.Core

namespace SafeVote

theorem answersFit_sound {cs : List Contest} {as : List Answer} (h : answersFit cs as)
    {a : Answer} (ha : a ∈ as) : ∃ c ∈ cs, c.Allows a := by
  induction cs generalizing as with
  | nil => cases as <;> simp_all [answersFit]
  | cons c cs ih =>
    cases as with
    | nil => simp at ha
    | cons x xs =>
      simp only [answersFit, Bool.and_eq_true, decide_eq_true_eq] at h
      rcases List.mem_cons.mp ha with rfl | hx
      · exact ⟨c, List.mem_cons_self, h.1⟩
      · obtain ⟨y, hy, ha'⟩ := ih h.2 hx
        exact ⟨y, List.mem_cons_of_mem _ hy, ha'⟩

theorem checkBatch_accepts (m : Manifest) (rs : List Record) (hm : m.Valid)
    (hlen : rs.length ≤ 1024) (hd : (rs.map Record.id).Nodup)
    (hr : ∀ r ∈ rs, r.ValidFor m) :
    ∃ b, checkBatch m rs = .ok b ∧ b.records = rs := by
  refine ⟨⟨rs, hm, hd, hr⟩, ?_, rfl⟩
  unfold checkBatch
  rw [dite_eq_left hm, ite_eq_right (Nat.not_lt.mpr hlen), dite_eq_left hd, dite_eq_left hr]

/-- Each accepted answer is bounded, distinct and drawn from its own contest. -/
theorem accepted_answer {m : Manifest} (b : Batch m) {r : Record} (hr : r ∈ b.records)
    {a : Answer} (ha : a ∈ r.answers) : ∃ c ∈ m.contests, c.Allows a :=
  answersFit_sound (b.recordsValid r hr).2.2 ha

theorem answersFit_contests {cs : List Contest} {as : List Answer} (h : answersFit cs as) :
    as.map Answer.contest = cs.map Contest.id := by
  induction cs generalizing as with
  | nil => cases as <;> simp_all [answersFit]
  | cons c cs ih =>
    cases as with
    | nil => simp [answersFit] at h
    | cons a as =>
      simp only [answersFit, Bool.and_eq_true, decide_eq_true_eq] at h
      simp [h.1.1, ih h.2]

theorem reported_count {m : Manifest} (b : Batch m) {c : Contest} (hc : c ∈ m.contests)
    {s : String} (hs : s ∈ c.options) :
    ∃ row ∈ (tally b).contests, row.contest = c.id ∧ (s, votes b.records c.id s) ∈ row.counts := by
  refine ⟨⟨c.id, c.options.map fun o => (o, votes b.records c.id o)⟩, ?_, rfl, ?_⟩
  · exact List.mem_map.mpr ⟨c, hc, rfl⟩
  · exact List.mem_map.mpr ⟨s, hs, rfl⟩

theorem challenged_excluded (rs : List Record) (r : Record) (h : r.disposition = .challenged)
    (c s : String) : votes (r :: rs) c s = votes rs c s := by
  simp [votes, isCast, h]

theorem cast_adds_selection (rs : List Record) (r : Record) (h : r.disposition = .cast)
    (c s : String) : votes (r :: rs) c s = votes rs c s + (if selected c s r then 1 else 0) := by
  simp [votes, List.countP_cons, isCast, h]

theorem votes_append (xs ys : List Record) (c s : String) :
    votes (xs ++ ys) c s = votes xs c s + votes ys c s := List.countP_append ..

theorem votes_permutation {xs ys : List Record} (h : xs.Perm ys) (c s : String) :
    votes xs c s = votes ys c s := h.countP_eq _

theorem votes_le_cast (rs : List Record) (c s : String) :
    votes rs c s ≤ rs.countP isCast := by
  unfold votes
  apply List.countP_mono_left
  intro r _ h
  simp only [Bool.and_eq_true] at h
  exact h.1

private theorem disposition_partition (rs : List Record) :
    rs.countP isCast + rs.countP (fun r => decide (r.disposition = .challenged)) = rs.length := by
  induction rs with
  | nil => rfl
  | cons r rs ih =>
    cases h : r.disposition <;> simp [isCast, h] at * <;> omega

theorem reported_challenged {m : Manifest} (b : Batch m) :
    (tally b).challenged = b.records.countP (fun r => decide (r.disposition = .challenged)) := by
  have := disposition_partition b.records
  simp only [tally]
  omega

theorem accounted_records {m : Manifest} (b : Batch m) :
    (tally b).cast + (tally b).challenged = b.records.length := by
  simp only [tally]
  have := List.countP_le_length (p := isCast) (l := b.records)
  omega

end SafeVote
