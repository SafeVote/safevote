import SafeVote.Format2.SignedSource
import SafeVote.Format2.AdmittedPart

/-! # Encrypted inputs to the integer sum tally (§10.1, steps 1–2)

A proposed grouping can choose only cells. Ballot identities, credentials,
contest membership, encrypted columns and their order come from the audit.
No claimed plaintext, decryption share or count-row signature is read here. -/

namespace SafeVote.Format2.SumInput
open Profile Cbor SumGroups

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {x : Lifecycle.Input}

inductive Products (shape : ContestShape) (inputs : List Contribution) :
    List Group → List (List Cipher) → Prop where
  | nil : Products shape inputs [] []
  | cons {g gs output rest}
      (size : (parts inputs g).length = g.ballots)
      (product : SumAggregate.aggregate shape (parts inputs g) = .ok output)
      (tail : Products shape inputs gs rest) :
      Products shape inputs (g :: gs) (output :: rest)

/-- All group parts are admitted before multiplication begins. This does
    not use the returned products or their associated proofs. -/
theorem admitted_parts {v : Lifecycle.Checked d code x} {id : Token} {inputs : List Contribution}
    (derived : collect v id = .ok inputs) (g : Group) :
    ∀ raw ∈ parts inputs g, SumAggregate.Admitted raw := by
  intro raw hit
  obtain ⟨c, mem, rfl⟩ := List.mem_map.mp hit
  have signed := ((collect_ok derived).2 c (List.mem_filter.mp mem).1).signed
  obtain ⟨_, _, _, _, _, _, shape, digest, _, _, _, _, _, _, _, _, _, _, _, verified⟩ := signed
  exact ⟨shape, _, _, _, digest, verified⟩

private def multiply (shape : ContestShape) (inputs : List Contribution)
    (admitted : ∀ g, ∀ raw ∈ parts inputs g, SumAggregate.Admitted raw) (groups : List Group) :
    Check { outputs // Products shape inputs groups outputs } :=
  match groups with
  | [] => .ok ⟨[], .nil⟩
  | g :: gs => do
    let selected := parts inputs g
    if size : selected.length = g.ballots then
      match ok : SumAggregate.aggregateAdmitted shape selected (admitted g) with
      | .error e => throw e
      | .ok product =>
        let rest ← multiply shape inputs admitted gs
        have full := (SumAggregate.aggregateAdmitted_eq shape selected (admitted g)).symm.trans ok
        return ⟨product :: rest.val, .cons size full rest.property⟩
    else throw "tally.group"

structure Checked (v : Lifecycle.Checked d code x) (id : Token) (groups : List Group) where
  contest : Definition.Contest
  declared : d.election.contests.find? (fun c => c.shape.id == id) = some contest
  inputs : List Contribution
  derived : collect v id = .ok inputs
  partition : SumGroups.Checked d.election.units d.election.policy.minimumGroupSize
    (inputs.map Contribution.cell) groups
  outputs : List (List Cipher)
  products : Products contest.shape inputs groups outputs

def verify (v : Lifecycle.Checked d code x) (id : Token) (groups : List Group) :
    Check (Checked v id groups) := do
  -- At most one occupied cell per voter, and no empty groups.
  require ((groups.take 65).length ≤ 64 &&
    groups.all (fun g => (g.cells.take 65).length ≤ 64)) "limits.exceeded"
  match declared : d.election.contests.find? (fun c => c.shape.id == id) with
  | none => throw "tally.rows"
  | some contest =>
    match derived : collect v id with
    | .error reason => throw reason
    | .ok inputs =>
      let partition ← SumGroups.verify d.election.units d.election.policy.minimumGroupSize
        (inputs.map Contribution.cell) groups
      let result ← multiply contest.shape inputs (admitted_parts derived) groups
      return ⟨contest,declared,inputs,derived,partition,result.val,result.property⟩

variable {v : Lifecycle.Checked d code x} {id : Token} {groups : List Group}

theorem Checked.total (s : Checked v id groups) :
    (groups.map Group.ballots).sum = s.inputs.length := by
  simpa using s.partition.total

theorem Products.atGroup {shape : ContestShape} {inputs : List Contribution}
    {outputs : List (List Cipher)} (p : Products shape inputs groups outputs)
    (i : Nat) (g : Group) (found : groups[i]? = some g) :
    ∃ out, outputs[i]? = some out ∧ (parts inputs g).length = g.ballots ∧
      SumAggregate.aggregate shape (parts inputs g) = .ok out ∧ out.length = shape.columns := by
  induction p generalizing i with
  | nil => simp at found
  | cons size product _ ih =>
    cases i with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at found
      subst g
      exact ⟨_, rfl, size, product, (SumAggregate.aggregate_ok product).2.1⟩
    | succ i => exact ih i found

end SafeVote.Format2.SumInput
