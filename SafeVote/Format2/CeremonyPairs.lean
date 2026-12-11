import Init

/-! Each guardian sends one share to every other guardian. The wire order
    increases first by sender, then by recipient, with both numbered from one. -/
namespace SafeVote.Format2.CeremonyPairs

def pairs (n : Nat) : List (Nat × Nat) :=
  let guardians := List.range' 1 n
  guardians.flatMap fun i => (guardians.erase i).map (i, ·)

theorem mem_pairs {n i j : Nat} :
    (i, j) ∈ pairs n ↔ 1 ≤ i ∧ i ≤ n ∧ 1 ≤ j ∧ j ≤ n ∧ i ≠ j := by
  have ids : (List.range' 1 n).Nodup := List.nodup_range'
  simp only [pairs, List.mem_flatMap, List.mem_map, Prod.mk.injEq, exists_eq_right_right,
    ids.mem_erase_iff, List.mem_range'_1]
  omega

theorem nodup_pairs (n : Nat) : (pairs n).Nodup := by
  have ids : (List.range' 1 n).Nodup := List.nodup_range'
  apply List.pairwise_flatMap.mpr
  constructor
  · intro i _
    exact List.Pairwise.map _ (fun _ _ ne eq => ne (congrArg Prod.snd eq)) (ids.erase i)
  · refine List.Pairwise.imp ?_ ids
    intro i j ne a ha b hb
    obtain ⟨_, _, rfl⟩ := List.mem_map.mp ha
    obtain ⟨_, _, rfl⟩ := List.mem_map.mp hb
    exact fun eq => ne (congrArg Prod.fst eq)

theorem length_pairs (n : Nat) : (pairs n).length = n * (n - 1) := by
  rw [pairs, List.length_flatMap, List.map_congr_left (g := fun _ => n - 1)]
  · rw [List.map_const', List.sum_replicate_nat, List.length_range']
  · intro i hi
    rw [List.length_map, List.length_erase_of_mem hi, List.length_range']

end SafeVote.Format2.CeremonyPairs
