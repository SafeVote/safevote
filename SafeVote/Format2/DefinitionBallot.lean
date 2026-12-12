import SafeVote.Format2.Definition
import SafeVote.Format2.PartSource

/-! # One ballot under the definition in force at its position (§§4.9 and 6)

The caller authenticates the current definition, the locked ceremony, the
exact ordered prefix of amendment IDs and the required revision. This path
uses the credential in the locked roll, so it applies only to a history
without credential replacements. It checks neither log position nor freshness. -/

namespace SafeVote.Format2.DefinitionBallot
open Profile

structure Derived (current : Definition.Election) (history : BallotContext.History)
    {path : Roll.Path} (member : Roll.Member current.units history.rollHeadDigest path)
    (revision : UInt64) where
  style : Definition.Style
  listed : style ∈ current.styles
  styled : style.ballot.id = member.leaf.styleId
  assigned : style.units.contains member.leaf.unitId.val = true
  bounded : member.head.size.toNat ≤ current.policy.limits.roll
  positive : revision ≠ 0

/-- Selection uses the authenticated leaf, never a style or handle supplied
    by the ballot. The same result feeds private preparation and public replay. -/
def derive (current : Definition.Election) (history : BallotContext.History)
    {path : Roll.Path} (member : Roll.Member current.units history.rollHeadDigest path)
    (revision : UInt64) : Check (Derived current history member revision) := do
  match found : current.styles.find? (fun s : Definition.Style => s.ballot.id == member.leaf.styleId) with
  | none => throw "ballot.style"
  | some s =>
    if assigned : s.units.contains member.leaf.unitId.val = true then
      if bounded : member.head.size.toNat ≤ current.policy.limits.roll then
        if positive : revision ≠ 0 then
          return ⟨s, List.mem_of_find?_eq_some found,
            eq_of_beq (List.find?_some
              (p := fun s : Definition.Style => s.ballot.id == member.leaf.styleId) found),
            assigned, bounded, positive⟩
        else throw "ballot.revision"
      else throw "limits.exceeded"
    else throw "ballot.style"

variable {current : Definition.Election} {history : BallotContext.History} {path : Roll.Path}
  {member : Roll.Member current.units history.rollHeadDigest path} {revision : UInt64}

def Derived.request (d : Derived current history member revision) : BallotContext.Request :=
  ⟨history, 1, d.style.ballot, member.leaf.handle, member.leaf.credentialId, revision⟩

def Derived.snapshot (d : Derived current history member revision) : DraftBallot.Snapshot :=
  d.request.snapshot

theorem Derived.bound (d : Derived current history member revision) :
    d.snapshot.election = history.code ∧ d.snapshot.key = history.keys.joint ∧
    d.snapshot.state.toNat = history.amendments.length ∧
    d.snapshot.binding.amendment = ElectionContext.state history.code history.amendments ∧
    d.snapshot.binding.handle = member.leaf.handle ∧
    d.snapshot.binding.credentialId = member.leaf.credentialId ∧
    d.snapshot.binding.styleId = member.leaf.styleId ∧ d.snapshot.binding.revision = revision :=
  ⟨rfl,rfl,d.request.state_eq,rfl,rfl,rfl,d.styled,rfl⟩

def policy (current : Definition.Election) : SignedBallot.Policy :=
  ⟨current.policy.allowed, current.authorities.authorities⟩

attribute [local irreducible] Derived.snapshot in
structure Checked (current : Definition.Election) (history : BallotContext.History)
    {path : Roll.Path} (member : Roll.Member current.units history.rollHeadDigest path)
    (revision : UInt64) (budget : ContestRandomness.Budget) (e : SignedBallot.Evidence) where
  derived : Derived current history member revision
  ballot : SignedBallot.Checked derived.snapshot (policy current) budget e
  origin : ballot.originOK member.leaf.credentialId = true

def verify (current : Definition.Election) (history : BallotContext.History)
    {path : Roll.Path} (member : Roll.Member current.units history.rollHeadDigest path)
    (revision : UInt64) (budget : ContestRandomness.Budget) (e : SignedBallot.Evidence) :
    Check (Checked current history member revision budget e) := do
  let derived ← derive current history member revision
  let signed ← SignedBallot.verify derived.snapshot (policy current) budget e
  if origin : signed.originOK member.leaf.credentialId = true then
    return ⟨derived, signed, origin⟩
  throw "credential.type"

variable {budget : ContestRandomness.Budget} {e : SignedBallot.Evidence}

theorem Checked.positions (c : Checked current history member revision budget e) :
    c.ballot.header.state.toNat = history.amendments.length ∧
    c.ballot.header.handle = member.leaf.handle ∧
    c.ballot.header.credentialId = member.leaf.credentialId ∧
    c.ballot.header.styleId = member.leaf.styleId ∧
    c.ballot.header.revision = revision := by
  have ok := c.ballot.verified
  unfold DraftBallot.checkParts at ok
  iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, handle, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, state, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, rev, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨u, style, _⟩ := Profile.Checked.bind_ok.mp ok
  cases u
  rw [beq_iff_eq.mp (Profile.Checked.require_ok.mp state)]
  exact ⟨c.derived.request.state_eq, beq_iff_eq.mp (Profile.Checked.require_ok.mp handle),
    c.ballot.current, (BallotPart.checkStyle_ok style).1.trans c.derived.styled,
    beq_iff_eq.mp (Profile.Checked.require_ok.mp rev)⟩

/-- Even a prefix of the correct length must supply the ordered IDs used by
    the proof transcript. This claim is about verification, not collision resistance. -/
theorem Checked.part (c : Checked current history member revision budget e)
    {i : Nat} {shape : ContestShape} {part : Bytes}
    (atShape : c.derived.style.ballot.contests[i]? = some shape)
    (atPart : e.parts[i]? = some part) :
    ∃ digest, c.ballot.header.parts.val[i]? = some (shape.id, digest) ∧
      sha part = digest.val ∧ ContestProof.verify shape budget
        (BallotHeader.binding (ElectionContext.state history.code history.amendments)
          c.ballot.header).digest history.keys.joint digest part = .ok () :=
  DraftBallot.checkParts_at c.ballot.verified atShape atPart

end SafeVote.Format2.DefinitionBallot
