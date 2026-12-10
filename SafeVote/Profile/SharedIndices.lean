import Std

/-! Counting shared indices is independent of any signing scheme or board. -/

namespace SafeVote.Profile

private theorem length_filter_split {α : Type} (p : α → Bool) (l : List α) :
    (l.filter p).length + (l.filter (fun a => !p a)).length = l.length := by
  induction l with
  | nil => rfl
  | cons a l ih => cases h : p a <;> simp [h] <;> omega

private theorem nodup_bounded {n : Nat} {l : List Nat} (hl : l.Nodup) (hb : ∀ i ∈ l, i < n) :
    l.length ≤ n := by
  have hsub : l ⊆ List.range n := fun i hi => List.mem_range.mpr (hb i hi)
  simpa using List.Nodup.length_le_of_subset hl hsub

/-- Inclusion and exclusion for two duplicate-free lists of indices below `n`. -/
theorem shared_indices {n : Nat} {xs ys : List Nat} (hx : xs.Nodup) (hy : ys.Nodup)
    (hxb : ∀ i ∈ xs, i < n) (hyb : ∀ i ∈ ys, i < n) :
    xs.length + ys.length ≤ n + (xs.filter ys.contains).length := by
  have hsplit := length_filter_split ys.contains xs
  have hunion : (ys ++ xs.filter (fun a => !ys.contains a)).Nodup := by
    rw [List.nodup_append]
    refine ⟨hy, List.Pairwise.filter _ hx, ?_⟩
    intro a ha b hb heq
    subst heq
    simp [ha] at hb
  have hbound := nodup_bounded hunion (by
    intro i hi
    rcases List.mem_append.mp hi with hi | hi
    · exact hyb i hi
    · exact hxb i (List.mem_filter.mp hi).1)
  rw [List.length_append] at hbound
  omega

end SafeVote.Profile
