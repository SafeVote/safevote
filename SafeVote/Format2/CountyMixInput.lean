import SafeVote.Format2.MixInput

/-! The county example has one nonempty, unmerged open contest shared by every
    counted ballot. Keep each admitted part attached to its ballot while sorting
    on the signed log position. This avoids a second search for each selected
    ballot. The signed v1 preview retains its own workload limits. -/
namespace SafeVote.Format2.CountyMixInput
open Profile MixInput

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
  {v : Lifecycle.Checked d code base}

def maxRows := Audit.AccountIndex.countyLimit
def maxColumns := 5

def capacity (n width : Nat) : Check Unit := do
  require (0 < n && 0 < width) "tally.input"
  require (n ≤ maxRows && width ≤ maxColumns) "limits.exceeded"

abbrev Part (xs : List SumInput.Contribution) := {c // c ∈ xs}

def sorted (xs : List SumInput.Contribution) : List (Part xs) :=
  xs.attach.mergeSort (fun a b => decide (a.val.ballot.position ≤ b.val.ballot.position))

/-- Sorting intact contributions produces precisely the same ballot sequence
    as the ordinary log-position sort, including its stable tie order. -/
theorem sorted_ballots (xs : List SumInput.Contribution) :
    (sorted xs).map (fun x => x.val.ballot) =
      (xs.map SumInput.Contribution.ballot).mergeSort (fun a b => decide (a.position ≤ b.position)) := by
  unfold sorted
  rw [List.map_mergeSort (s := fun a b : Canvass.Ballot => decide (a.position ≤ b.position))
    (fun _ _ _ _ => rfl), List.attach_map_val]

/-- Read the tracker and every ciphertext from this occurrence only. -/
def readRow (s : Selection v) (x : Part s.parts) : Check (Digest × Row) := do
  let t ← tracker ⟨x.val.ballot, [s.shape.id]⟩
  let cells ← partColumns s.contest x.val.part (s.admitted x.property)
  return (t,cells)

theorem readRow_source (s : Selection v) (x : Part s.parts) {t cells}
    (ok : readRow s x = .ok (t,cells)) :
    t.val = x.val.ballot.tracker ∧ SumInput.SignedAt v s.shape.id x.val ∧
    ∃ marks chunks, SumAggregate.read s.shape x.val.part = .ok marks ∧
      text s.contest x.val.part = .ok chunks ∧
      cells = marks.map (fun c => (point c.a, point c.b)) ++
        chunks.map (fun c => (c.alpha,c.beta)) := by
  obtain ⟨a,got,rest⟩ := Checked.bind_ok.mp ok
  obtain ⟨cs,read,ret⟩ := Checked.bind_ok.mp rest
  cases ret
  obtain ⟨marks,parsed,rest⟩ := Checked.bind_ok.mp read
  obtain ⟨chunks,checked,out⟩ := Checked.bind_ok.mp rest
  rw [SumAggregate.reread_eq] at parsed
  refine ⟨?_,(s.signed x.property).2,marks,chunks,parsed,checked,(Checked.pure_ok.mp out).symm⟩
  unfold tracker at got
  split at got <;> cases got
  rfl

/-- Successful preparation carries the same unit derivation used by the
    ordinary mix and orders its complete counted inventory by log position.
    The successful map pairs the source tracker with that same source's cells. -/
def Source (v : Lifecycle.Checked d code base) (p : Prepared) : Prop :=
  ∃ s : Selection v, ∃ group unit output,
    openContests d = [s.contest] ∧ s.contest.mixGroup? = some group ∧
    (sorted s.parts).map (fun x => x.val.ballot) = ordered v ∧
    MixUnits.derive code group [s.shape.id] d.election.policy.minimumGroupSize
      (eligible v [s.shape.id] (ordered v)) = .ok [unit] ∧
    unit.merged = false ∧ unit.ballots.map MixUnits.Ballot.ref = ordered v ∧
    (sorted s.parts).mapM (readRow s) = .ok output ∧
    p = ⟨unit.id,[s.contest],output.map Prod.fst,output.map Prod.snd⟩

private def one (xs : List α) (why : String) : Check {x // xs = [x]} :=
  match xs with
  | [x] => .ok ⟨x,rfl⟩
  | _ => .error why

private def groupOf (c : Definition.Contest) : Check {g // c.mixGroup? = some g} :=
  match c.mixGroup? with
  | some g => .ok ⟨g,rfl⟩
  | none => .error "tally.unit"

def checked (v : Lifecycle.Checked d code base) : Check {p : Prepared // Source v p} := do
  let ⟨contest,cs⟩ ← one (openContests d) "class.unsupported"
  let ⟨group,cg⟩ ← groupOf contest
  require (!contest.shape.ranked && contest.shape.bound == 1) "class.unsupported"
  let n := v.counted.length
  capacity n (contest.shape.columns + contest.shape.textCiphertexts)
  let ⟨parts, collected⟩ ← OpenRow.witness (SumInput.collect v contest.shape.id)
  let s : Selection v := ⟨contest,parts,collected⟩
  if complete : parts.length = n then
    have covered : parts.map SumInput.Contribution.ballot = v.counted := by
      apply List.Sublist.eq_of_length
      · rw [(SumInput.collect_ok collected).1]; exact List.filter_sublist
      · simpa [n] using complete
    let selected := sorted s.parts
    let refs := selected.map (fun x => x.val.ballot)
    have order : refs = ordered v := by
      change (sorted s.parts).map _ = _
      rw [sorted_ballots]; exact congrArg (List.mergeSort · _) covered
    let ⟨units,planned⟩ ← OpenRow.witness (MixUnits.derive code group [s.shape.id]
      d.election.policy.minimumGroupSize (eligible v [s.shape.id] refs))
    let ⟨u,us⟩ ← one units "tally.unit"
    if ordinary : u.merged = false ∧ u.ballots.length = n then
      have plan := MixUnits.derive_refs_sublist planned (u := u) (by simp [us])
      have refsOf : (u.ballots.map MixUnits.Ballot.ref).Sublist (ordered v) := by
        simpa [eligible,List.map_map,Function.comp_def,order] using plan
      have countEq := (ordered_counted v).1.length_eq
      have aligned := refsOf.eq_of_length (by simp [ordinary.2,countEq,n])
      let ⟨output, made⟩ ← OpenRow.witness (selected.mapM (readRow s))
      return ⟨⟨u.id,[contest],output.map Prod.fst,output.map Prod.snd⟩,
        s,group,u,output,cs,cg,order,order ▸ us ▸ planned,ordinary.1,aligned,made,rfl⟩
    throw "tally.unit"
  throw "tally.input"

def derive (v : Lifecycle.Checked d code base) : Check Prepared :=
  do return (← checked v).val

theorem derive_source {p : Prepared} (ok : derive v = .ok p) : Source v p := by
  obtain ⟨val,_,done⟩ := Checked.bind_ok.mp ok
  cases done
  exact val.property

end SafeVote.Format2.CountyMixInput
