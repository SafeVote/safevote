import SafeVote.Format2.OpenRow
import SafeVote.Format2.MixUnits
import SafeVote.Format2.SumInput
import SafeVote.Format2.ShuffleTranscript

/-! # Form initial shuffle matrices from the closed, unamended audit

Selection is shared with the homomorphic tally. A mix needs the same signed
parts in log order, with each ballot contributing a whole row. The preview
supports binary marks. Text slots need their own admitted ballot path. -/
namespace SafeVote.Format2.MixInput
open Profile Cbor

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}

/-- The canvass returns roster order. Mix ordering uses the signed log position. -/
def ordered (v : Lifecycle.Checked d code base) :=
  v.counted.mergeSort (fun a b => decide (a.position ≤ b.position))

theorem ordered_counted (v : Lifecycle.Checked d code base) :
    (ordered v).Perm v.counted ∧
    (ordered v).Pairwise (fun a b => a.position ≤ b.position) := by
  refine ⟨List.mergeSort_perm _ _, ?_⟩
  have h := List.pairwise_mergeSort
    (le := fun a b : Canvass.Ballot => decide (a.position ≤ b.position))
    (by simp; intros; omega) (by simp; intros; omega) v.counted
  simpa [ordered] using h

structure Selection (v : Lifecycle.Checked d code base) where
  shape : ContestShape
  parts : List SumInput.Contribution
  collected : SumInput.collect v shape.id = .ok parts

variable {v : Lifecycle.Checked d code base}

theorem Selection.signed (s : Selection v) {c : SumInput.Contribution} (inside : c ∈ s.parts) :
    c.ballot ∈ v.counted ∧ SumInput.SignedAt v s.shape.id c := by
  have mem := List.mem_map_of_mem (f := SumInput.Contribution.ballot) inside
  rw [(SumInput.collect_ok s.collected).1] at mem
  exact ⟨(List.mem_filter.mp mem).1, ((SumInput.collect_ok s.collected).2 c inside).signed⟩

private theorem admitted (s : Selection v) {c : SumInput.Contribution} (inside : c ∈ s.parts) :
    SumAggregate.Admitted c.part := by
  obtain ⟨_, _, _, _, _, _, shape, digest, _, _, _, _, _, _, _, _, _, _, _, verified⟩ :=
    (s.signed inside).2
  exact ⟨shape, _, _, _, digest, verified⟩

private def select (v : Lifecycle.Checked d code base) (c : Definition.Contest) :
    Check (Selection v) := do
  require (c.shape.textCiphertexts == 0 && !c.shape.ranked && c.shape.bound == 1)
    "class.unsupported"
  let ⟨parts,ok⟩ ← OpenRow.witness (SumInput.collect v c.shape.id)
  return ⟨c.shape, parts, ok⟩

abbrev Row := List (Bytes × Bytes)

def columns (s : Selection v) (merged : Bool) (b : MixUnits.Ballot Canvass.Ballot) :
    Check Row := do
  match found : s.parts.find? (fun c => c.ballot == b.ref) with
  | none =>
    require (merged && !b.contests.contains s.shape.id &&
      !SumInput.participates v s.shape.id b.ref) "tally.input"
    return List.replicate s.shape.columns (point 1, point 1)
  | some c =>
    require (b.contests.contains s.shape.id) "tally.input"
    let cells ← SumAggregate.reread s.shape c.part (admitted s (List.mem_of_find?_eq_some found))
    return cells.map fun cell => (point cell.a, point cell.b)

/-- Every unpadded run of ciphertexts is exactly the decoded signed part for
    this ballot. The ballot belongs to the same selection as the sum tally. -/
theorem columns_signed {s : Selection v} {b : MixUnits.Ballot Canvass.Ballot}
    {out : Row} {merged : Bool} (present : b.contests.contains s.shape.id = true)
    (ok : columns s merged b = .ok out) :
    ∃ c cells, c.ballot = b.ref ∧ b.ref ∈ v.counted ∧ SumInput.SignedAt v s.shape.id c ∧
      SumAggregate.read s.shape c.part = .ok cells ∧
      out = cells.map (fun cell => (point cell.a, point cell.b)) := by
  unfold columns at ok
  split at ok
  · obtain ⟨_, yes, _⟩ := Profile.Checked.bind_ok.mp ok
    rw [present] at yes
    have h := Profile.Checked.require_ok.mp yes
    simp at h
  next c found =>
    have matched := List.find?_some found
    have eq : c.ballot = b.ref := beq_iff_eq.mp matched
    obtain ⟨mem,signed⟩ := s.signed (List.mem_of_find?_eq_some found)
    obtain ⟨_,_,ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨cells,read,result⟩ := Profile.Checked.bind_ok.mp ok
    rw [SumAggregate.reread_eq] at read
    exact ⟨c,cells,eq,eq ▸ mem,signed,read,(Profile.Checked.pure_ok.mp result).symm⟩

structure Prepared where
  id : Digest
  shapes : List ContestShape
  trackers : List Digest
  initial : ShuffleTranscript.Rows

def tracker (b : MixUnits.Ballot Canvass.Ballot) : Check Digest :=
  if size : b.ref.tracker.size = 32 then .ok ⟨b.ref.tracker, size⟩ else .error "tally.input"

def lookup (selections : List (Selection v)) (id : Token) : Check (Selection v) :=
  match selections.find? (fun s => s.shape.id == id) with
  | some s => .ok s
  | none => .error "tally.unit"

def row (chosen : List (Selection v)) (merged : Bool) (b : MixUnits.Ballot Canvass.Ballot) :
    Check Row := do
  return (← chosen.mapM (fun s => columns s merged b)).flatten

def prepare (selections : List (Selection v)) (unit : MixUnits.Unit Canvass.Ballot) :
    Check Prepared := do
  let chosen ← unit.contests.mapM (lookup selections)
  let width := (chosen.map fun s => s.shape.columns).sum
  require (unit.ballots.length ≤ 64 && unit.ballots.length * width ≤ 256) "limits.exceeded"
  let trackers ← unit.ballots.mapM tracker
  let initial ← unit.ballots.mapM (row chosen unit.merged)
  return ⟨unit.id, chosen.map Selection.shape, trackers, initial⟩

def openContests (d : Definition.Checked caps mode pin raw) : List Definition.Contest :=
  d.election.contests.filter (fun c => c.mixGroup?.isSome)

def groups (contests : List Definition.Contest) : List Token :=
  (contests.filterMap Definition.Contest.mixGroup?).eraseDups

def members (contests : List Definition.Contest) (group : Token) : List Definition.Contest :=
  contests.filter (fun c => c.mixGroup? == some group)

def eligible (v : Lifecycle.Checked d code base) (ids : List Token) (ballots : List Canvass.Ballot) :=
  ballots.map fun b => MixUnits.Ballot.mk b (ids.filter fun id => SumInput.participates v id b)

def deriveGroup (v : Lifecycle.Checked d code base) (contests : List Definition.Contest)
    (ballots : List Canvass.Ballot) (group : Token) : Check (List Prepared) := do
  let cs := members contests group
  let ids := cs.map (fun c => c.shape.id)
  let units ← MixUnits.derive code group ids d.election.policy.minimumGroupSize (eligible v ids ballots)
  let selections ← cs.mapM (select v)
  units.mapM (prepare selections)

/-- Group order is first occurrence in the signed definition. Within a group
    short styles merge before any proof or claimed plaintext is consulted. -/
def derive (v : Lifecycle.Checked d code base) : Check (List Prepared) := do
  let contests := openContests d
  let batches ← (groups contests).mapM (deriveGroup v contests (ordered v))
  return batches.flatten

end SafeVote.Format2.MixInput
