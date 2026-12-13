import SafeVote.Format2.OpenDerivedContests
import SafeVote.Format2.OpenProductLists

/-! A declared open contest belongs to exactly one mix group. Multiplying
its column across the definition's groups includes its factor once. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile Cbor OpenColumnProduct

private theorem distinct_tokens (xs : List Token) : xs.eraseDups.Nodup := by
  match xs with
  | [] => simp
  | a :: rest =>
    rw [List.eraseDups_cons, List.nodup_cons]
    exact ⟨by simp, distinct_tokens _⟩
termination_by xs.length
decreasing_by exact Nat.lt_succ_of_le (List.length_filter_le _ _)

theorem groups_nodup (contests : List Definition.Contest) :
    (MixInput.groups contests).Nodup := distinct_tokens _

variable {caps mode pin raw} (d : Definition.Checked caps mode pin raw)

theorem group_for_contest {c : Definition.Contest} (hc : c ∈ MixInput.openContests d) :
    ∃ g, c.mixGroup? = some g ∧ g ∈ MixInput.groups (MixInput.openContests d) ∧
      ∀ h, c.shape.id ∈ MixInput.groupIds (MixInput.openContests d) h ↔ h = g := by
  obtain ⟨inDefinition, isOpen⟩ := List.mem_filter.mp hc
  obtain ⟨g, assigned⟩ := Option.isSome_iff_exists.mp isOpen
  refine ⟨g, assigned, List.mem_eraseDups.mpr (List.mem_filterMap.mpr ⟨c, hc, assigned⟩), ?_⟩
  intro h
  constructor
  · intro found
    obtain ⟨other, member, sameId⟩ := List.mem_map.mp found
    obtain ⟨openOther, declared⟩ := List.mem_filter.mp member
    have same := contest_eq_of_id d (List.mem_filter.mp openOther).1 inDefinition sameId
    subst other
    exact Option.some.inj ((beq_iff_eq.mp declared).symm.trans assigned)
  · rintro rfl
    exact List.mem_map.mpr ⟨c, List.mem_filter.mpr ⟨hc, beq_iff_eq.mpr assigned⟩, rfl⟩

private theorem product_single_group {groups : List Token} {key : Token} {f : Token → Nat}
    (distinct : groups.Nodup) (occurs : key ∈ groups) (small : f key < p)
    (others : ∀ g ∈ groups, g ≠ key → f g = 1) :
    product f groups = f key := by
  induction groups with
  | nil => cases occurs
  | cons h rest ih =>
    obtain ⟨fresh, tail⟩ := List.nodup_cons.mp distinct
    change mul (f h) (product f rest) = f key
    by_cases same : h = key
    · subst h
      have ones : product f rest = 1 := product_ones fun g hg =>
        others g (.tail _ hg) (fun eq => fresh (eq ▸ hg))
      rw [ones, mul_one small]
    · rw [others h (.head _) same, ih tail ((List.mem_cons.mp occurs).resolve_left (Ne.symm same))
        (fun g hg => others g (.tail _ hg)), one_mul small]

/-- If every group that omits the contest contributes one, the product
across all signed groups equals the factor from the contest's own group. -/
theorem group_product {c : Definition.Contest} (hc : c ∈ MixInput.openContests d)
    (f : Token → Nat) {value : Nat} (small : value < p)
    (present : ∀ g ∈ MixInput.groups (MixInput.openContests d),
      c.shape.id ∈ MixInput.groupIds (MixInput.openContests d) g → f g = value)
    (absent : ∀ g ∈ MixInput.groups (MixInput.openContests d),
      c.shape.id ∉ MixInput.groupIds (MixInput.openContests d) g → f g = 1) :
    product f (MixInput.groups (MixInput.openContests d)) = value := by
  obtain ⟨g, _, inside, only⟩ := group_for_contest d hc
  have selected := present g inside ((only g).2 rfl)
  exact (product_single_group (groups_nodup _) inside (selected ▸ small)
    (fun h found ne => absent h found (fun member => ne ((only h).1 member)))).trans selected

theorem group_product_if {c : Definition.Contest} (hc : c ∈ MixInput.openContests d)
    {value : Nat} (small : value < p) :
    product (fun g => if c.shape.id ∈ MixInput.groupIds (MixInput.openContests d) g then value else 1)
      (MixInput.groups (MixInput.openContests d)) = value :=
  group_product d hc _ small (fun _ _ h => by simp [h]) (fun _ _ h => by simp [h])

end SafeVote.Format2.OpenDecrypt
