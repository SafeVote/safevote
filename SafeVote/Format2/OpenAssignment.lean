import SafeVote.Format2.MixInputSource

/-! Contest membership in a derived unit comes from the counted ballots'
participating contests in the signed definition. -/
namespace SafeVote.Format2.OpenDecrypt
open Cbor
variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
  {v : Lifecycle.Checked d code base}

private theorem eligible_contest {ids : List Token} {bs : List Canvass.Ballot}
    {participating : List (MixUnits.Ballot Canvass.Ballot)}
    (kept : MixUnits.participating ids (MixInput.eligible v ids bs) = .ok participating)
    {b : MixUnits.Ballot Canvass.Ballot} (hb : b ∈ participating) (target : Token) :
    target ∈ b.contests ↔ target ∈ ids ∧ SumInput.participates v target b.ref = true := by
  obtain ⟨original,source,ref,contests⟩ := MixUnits.participating_source kept hb
  obtain ⟨ballot,_,rfl⟩ := List.mem_map.mp source
  rw [contests, ← ref]
  exact List.mem_filter

/-- Each unit uses contests from its group. A contest omitted by the unit
has no participating ballots in that unit, including after short-unit merging. -/
theorem assignment {group : Token} {units : List (MixUnits.Unit Canvass.Ballot)}
    (ok : MixUnits.derive code group (MixInput.groupIds (MixInput.openContests d) group)
      d.election.policy.minimumGroupSize
      (MixInput.eligible v (MixInput.groupIds (MixInput.openContests d) group) (MixInput.ordered v)) =
        .ok units)
    {unit : MixUnits.Unit Canvass.Ballot} (hu : unit ∈ units) {target : Token} :
    (target ∈ unit.contests → target ∈ MixInput.groupIds (MixInput.openContests d) group) ∧
    (target ∈ MixInput.groupIds (MixInput.openContests d) group → target ∉ unit.contests →
      ∀ b ∈ unit.ballots, SumInput.participates v target b.ref = false) := by
  obtain ⟨eligible,kept,bucket⟩ := MixUnits.derive_bucket ok hu
  rcases MixUnits.derive_shape ok hu kept with all | ⟨⟨w,hw,shape⟩,assigned⟩
  · rw [all]
    exact ⟨id,fun inside absent => (absent inside).elim⟩
  · constructor
    · intro inside
      exact ((eligible_contest kept hw target).mp (shape ▸ inside)).1
    · intro inGroup missing b inUnit
      have member : b ∈ eligible := (List.mem_filter.mp (bucket ▸ inUnit)).1
      cases h : SumInput.participates v target b.ref with
      | false => rfl
      | true =>
        exact False.elim (missing (assigned b inUnit ▸
          (eligible_contest kept member target).mpr ⟨inGroup,h⟩))

end SafeVote.Format2.OpenDecrypt
