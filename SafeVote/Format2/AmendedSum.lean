import SafeVote.Format2.AmendedCanvassSource
import SafeVote.Format2.SumInput

/-! # Integer inputs after definition changes

Use the contest's original signed slot on the selected ballot. No later
definition can reinterpret a voided ciphertext as a new contribution. -/
namespace SafeVote.Format2.AmendedSum
open Profile Cbor SumGroups SumInput AmendedCanvass
variable {mode : Definition.Mode} {pin code : Digest} {x : AmendedCanvass.Input}
    {v : AmendedCanvass.Checked mode pin code x} {id : Token}

def participates (id : Token) (r : AmendedScan.Receipt) : Bool :=
  r.retained.any (fun p => p.1 == id)

structure Collected (v : AmendedCanvass.Checked mode pin code x) (id : Token)
    (rs : List AmendedScan.Receipt) where
  inputs : List Contribution
  ordered : inputs.map Contribution.ballot = (rs.filter (participates id)).map asBallot
  source : ∀ c ∈ inputs, ∃ r ∈ rs, ∃ digest, (id,digest) ∈ r.retained ∧
    c.ballot = asBallot r ∧ ∃ s : SignedPart v r id digest,
      c.part = s.raw ∧ c.cell = ⟨s.leaf.unitId,s.leaf.category⟩

def collect (v : AmendedCanvass.Checked mode pin code x) (id : Token)
    (rs : List AmendedScan.Receipt) (members : ∀ r ∈ rs, r ∈ v.selected) :
    Check (Collected v id rs) :=
  match rs with
  | [] => .ok ⟨[],rfl,by simp⟩
  | r :: rest => do
    let tail ← collect v id rest (fun b hb => members b (List.mem_cons_of_mem _ hb))
    match found : r.retained.find? (fun p => p.1 == id) with
    | none =>
      have missed : participates id r = false := by
        apply Bool.eq_false_iff.mpr
        intro yes
        obtain ⟨p,hp,eq⟩ := List.any_eq_true.mp yes
        exact List.find?_eq_none.mp found p hp eq
      return ⟨tail.inputs, by simp [tail.ordered, missed], by
        intro c hc
        obtain ⟨b,hb,source⟩ := tail.source c hc
        exact ⟨b,List.mem_cons_of_mem _ hb,source⟩⟩
    | some p =>
      have ret := List.mem_of_find?_eq_some found
      have named : p.1 = id := eq_of_beq (List.find?_some (p := fun p : Token × Digest => p.1 == id) found)
      have hit : participates id r = true := List.any_eq_true.mpr ⟨p,ret,by simp [named]⟩
      let c ← contribution v r (members r (List.mem_cons_self ..)) p ret
      return ⟨c.val :: tail.inputs, by simp [tail.ordered, hit, c.property.1], by
        intro z hz
        rcases List.mem_cons.mp hz with eq | later
        · subst z
          refine ⟨r,List.mem_cons_self ..,p.2,?_,c.property.1,?_⟩
          · rw [← named]; exact ret
          · rw [← named]; exact c.property.2.2
        · obtain ⟨b,hb,source⟩ := tail.source z later
          exact ⟨b,List.mem_cons_of_mem _ hb,source⟩⟩

/-- A count row consumes the latest eligible ballot for the handle only if
    its original contest part survived. An earlier revision retaining the
    contest cannot supply a substitute. -/
theorem Collected.input_iff_latest (cs : Collected v id v.selected) (b : AmendedScan.Receipt)
    (member : b ∈ v.audit.receipts) :
    (∃ c ∈ cs.inputs, c.ballot.position = b.position) ↔
      v.LatestEligible b ∧ participates id b := by
  rw [← v.selected_iff_latest]
  constructor
  · rintro ⟨c, inside, pos⟩
    obtain ⟨r, selected, digest, kept, ballot, _⟩ := cs.source c inside
    rw [ballot] at pos
    cases v.receipt_eq_of_position selected member pos.symm
    exact ⟨selected, List.any_eq_true.mpr ⟨_, kept, beq_self_eq_true _⟩⟩
  · rintro ⟨selected, kept⟩
    have present : asBallot b ∈ cs.inputs.map Contribution.ballot := by
      rw [cs.ordered]
      exact List.mem_map_of_mem (List.mem_filter.mpr ⟨selected, kept⟩)
    obtain ⟨c, inside, ballot⟩ := List.mem_map.mp present
    exact ⟨c, inside, congrArg Canvass.Ballot.position ballot⟩

theorem Collected.admitted {rs} (cs : Collected v id rs) (g : Group) :
    ∀ raw ∈ parts cs.inputs g, SumAggregate.Admitted raw := by
  intro raw inside
  obtain ⟨c,mem,rfl⟩ := List.mem_map.mp inside
  obtain ⟨_,_,_,_,_,s,eq,_⟩ := cs.source c (List.mem_filter.mp mem).1
  rw [eq]
  exact s.admitted

def election (v : AmendedCanvass.Checked mode pin code x) :=
  v.audit.timeline.view.current.checked.election

structure Checked (v : AmendedCanvass.Checked mode pin code x) (id : Token) (groups : List Group) where
  contest : Definition.Contest
  declared : (election v).contests.find? (fun c => c.shape.id == id) = some contest
  collected : Collected v id v.selected
  partition : SumGroups.Checked (election v).units (election v).policy.minimumGroupSize
    (collected.inputs.map Contribution.cell) groups
  outputs : List (List Cipher)
  products : Products contest.shape collected.inputs groups outputs

def verify (v : AmendedCanvass.Checked mode pin code x) (id : Token) (groups : List Group) :
    Check (Checked v id groups) := do
  require ((groups.take 65).length ≤ 64 &&
    groups.all (fun g => (g.cells.take 65).length ≤ 64)) "limits.exceeded"
  match declared : (election v).contests.find? (fun c => c.shape.id == id) with
  | none => throw "tally.rows"
  | some contest =>
    let cs ← collect v id v.selected (fun _ h => h)
    let partition ← SumGroups.verify (election v).units (election v).policy.minimumGroupSize
      (cs.inputs.map Contribution.cell) groups
    let result ← SumInput.multiply contest.shape cs.inputs cs.admitted groups
    return ⟨contest,declared,cs,partition,result.val,result.property⟩

theorem Checked.turnout {groups} (s : Checked v id groups) :
    (groups.map Group.ballots).sum = (v.selected.filter (participates id)).length := by
  have n := congrArg List.length s.collected.ordered
  simp only [List.length_map] at n
  simpa [n] using s.partition.total

end SafeVote.Format2.AmendedSum
