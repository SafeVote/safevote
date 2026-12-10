import SafeVote.Format2.SumCollect
import SafeVote.Format2.Tally

/-! # Conservation of contributions across reporting groups (§10.1)

The partition covers cells, but several handles may occupy the same
cell and different voters may supply equal part bytes. Keep the complete
contributions until after proving that grouping only permutes them. -/

namespace SafeVote.Format2
open Profile Cbor SumGroups

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}
  {v : Lifecycle.Checked d code base}

namespace SumInput

variable {id : Token} {groups : List Group}

/-- Use precisely the filter in `parts`, retaining the ballot and cell.
    Within a group the filter cannot duplicate an input. Across groups
    the same input would have to occupy two disjoint lists of cells. -/
theorem Checked.grouped_perm (s : Checked v id groups) :
    (groups.flatMap fun g => s.inputs.filter (fun i => g.cells.contains i.cell)).Perm
      s.inputs := by
  have unique : s.inputs.Nodup := by
    apply List.nodup_iff_pairwise_ne.mpr
    exact List.Pairwise.of_map (fun i : Contribution => i.ballot.handle)
      (fun _ _ different same => different (congrArg (fun i : Contribution => i.ballot.handle) same))
      (List.nodup_iff_pairwise_ne.mp s.no_duplicates)
  refine (List.perm_ext_iff_of_nodup ?_ unique).mpr ?_
  · refine List.nodup_iff_pairwise_ne.mpr (List.pairwise_flatMap.mpr ⟨?_, ?_⟩)
    · exact fun _ _ => List.nodup_iff_pairwise_ne.mp (unique.sublist List.filter_sublist)
    · have apart := (List.pairwise_flatMap.mp
        (List.nodup_iff_pairwise_ne.mp s.partition.disjoint)).2
      refine apart.imp ?_
      intro g h disjoint a ha b hb same
      subst b
      exact disjoint a.cell (List.contains_iff_mem.mp (List.mem_filter.mp ha).2)
        a.cell (List.contains_iff_mem.mp (List.mem_filter.mp hb).2) rfl
  · intro i
    constructor
    · intro present
      obtain ⟨_, _, inside⟩ := List.mem_flatMap.mp present
      exact (List.mem_filter.mp inside).1
    · intro inside
      have covered := (s.partition.exactCells i.cell).mpr (List.mem_map_of_mem inside)
      obtain ⟨g, hg, member⟩ := List.mem_flatMap.mp covered
      exact List.mem_flatMap.mpr ⟨g, hg, List.mem_filter.mpr
        ⟨inside, List.contains_iff_mem.mpr member⟩⟩

theorem Checked.grouped_handles (s : Checked v id groups) :
    ((groups.flatMap fun g => s.inputs.filter (fun i => g.cells.contains i.cell)).map
      (fun i => i.ballot.handle)).Nodup :=
  (s.grouped_perm.map (fun i => i.ballot.handle)).nodup_iff.mpr s.no_duplicates

/-- Equal byte strings retain their full multiplicity across the actual
    lists passed to the aggregate operation. -/
theorem Checked.parts_perm (s : Checked v id groups) :
    (groups.flatMap (parts s.inputs)).Perm (s.inputs.map Contribution.part) := by
  have perm := s.grouped_perm.map Contribution.part
  rw [List.map_flatMap] at perm
  exact perm

theorem Checked.part_count (s : Checked v id groups) (part : Bytes) :
    (groups.flatMap (parts s.inputs)).count part =
      (s.inputs.map Contribution.part).count part :=
  s.parts_perm.count_eq part

end SumInput

open SumInput

/-- For every returned contest, its published grouping repartitions the
    successful collection of exactly the participating counted ballots.
    This also applies to a contest with no participating ballots. -/
theorem Tally.Checked.group_partition {x : TallyLog.Input} (t : Tally.Checked v x)
    (out : Tally.Result) (mem : out ∈ t.results) :
    ∃ inputs, collect v out.contest = .ok inputs ∧
      let grouped := out.groups.flatMap fun g =>
        inputs.filter (fun i => g.1.cells.contains i.cell)
      grouped.Perm inputs ∧
      (grouped.map Contribution.ballot).Perm (v.counted.filter (participates v out.contest)) ∧
      (grouped.map (fun i => i.ballot.handle)).Nodup ∧
      (out.groups.flatMap fun g => parts inputs g.1).Perm (inputs.map Contribution.part) := by
  obtain ⟨_, _, _, ok, rfl⟩ := t.checked.authenticated mem
  have ballots := ok.grouped.grouped_perm.map Contribution.ballot
  rw [ok.grouped.ordered] at ballots
  refine ⟨ok.grouped.inputs, ok.grouped.derived, ?_⟩
  have all := And.intro ok.grouped.grouped_perm (And.intro ballots
    (And.intro ok.grouped.grouped_handles ok.grouped.parts_perm))
  simp only [Tally.result, List.flatMap_map] at all ⊢
  exact all

end SafeVote.Format2
