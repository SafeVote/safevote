import SafeVote.Format2.AuditReference
import SafeVote.Format2.DefinitionBallot
import SafeVote.Format2.DefinitionSelection

/-! # Account transitions under the definition at the current log position

The caller authenticates the lock and roll, replays the signed definition
changes, supplies their exact ordered ids and checks each new roll limit.
Credential changes are already authenticated. A ballot uses the current
style and policy, while the registration and election code stay fixed. -/

namespace SafeVote.Format2.AmendedAccount
open Cbor Profile

variable {c : LockedLog.Config} {styles : List Definition.Style}

def Replacement (current : Definition.Election) (size position : Nat) (change : Roll.Change)
    (old next : Audit.Account c styles) : Prop :=
  Audit.ReplacementWith (DefinitionBallot.policy current) current.policy.replacement
    size position change old next

def replace (table : Audit.Accounts c styles) (current : Definition.Election)
    (size position : Nat) (change : Roll.Change) :
    Check (Audit.Updated table change.handle (Replacement current size position change)) :=
  Audit.replaceWith table (DefinitionBallot.policy current) current.policy.replacement
    size position change

def request (old : Audit.Account c styles) (style : Definition.Style) (ids : List Digest)
    (h : BallotHeader) (state : h.state.toNat = ids.length) : BallotContext.Request :=
  let history := {c.history with amendments := ids, fits := by rw [← state]; exact h.state.toNat_lt}
  ⟨history, c.version, style.ballot, old.registration.leaf.handle, old.current.id, h.revision⟩

/-- Keep proof of a successful verification for the exact supplied header,
    under the active definition and current credential. -/
structure Verified (current : Definition.Election) (ids : List Digest) (entry : LogEntry)
    (item : LockedLog.Earlier) (h : BallotHeader) (old : Audit.Account c styles) where
  state : h.state.toNat = ids.length
  style : Definition.Style
  listed : style ∈ current.styles
  styled : style.ballot.id = old.registration.leaf.styleId
  assigned : style.units.contains old.registration.leaf.unitId.val = true
  checked : SignedBallot.Checked (request old style ids h state).snapshot
    (DefinitionBallot.policy current) Audit.work ⟨item.credential, entry, item.header, item.parts⟩
  same : checked.header = h

def Ballot (current : Definition.Election) (ids : List Digest)
    (entry : LogEntry) (item : LockedLog.Earlier) (h : BallotHeader)
    (old next : Audit.Account c styles) : Prop :=
  BallotHeader.bind c.version c.history.code entry item.header = .ok h ∧
  h.state.toNat = ids.length ∧ next.current = old.current ∧
  Nonempty (Verified current ids entry item h old) ∧
  Admission.step current.policy.replacement old.admission (.ballot h.revision) = .ok next.admission

def ballot (table : Audit.Accounts c styles) (current : Definition.Election) (ids : List Digest)
    (entry : LogEntry) (item : LockedLog.Earlier) (h : BallotHeader)
    (bound : BallotHeader.bind c.version c.history.code entry item.header = .ok h) :
    Check (Audit.Updated table h.handle (Ballot current ids entry item h)) := do
  if state : h.state.toNat = ids.length then
    match found : table[h.handle.val]? with
    | none => throw "ballot.handle"
    | some old =>
      let leaf := old.registration.leaf
      if named : leaf.handle = h.handle then
        match listed : current.styles.find? (fun s : Definition.Style => s.ballot.id == leaf.styleId) with
        | none => throw "ballot.style"
        | some style =>
          if assigned : style.units.contains leaf.unitId.val = true then
            let snapshot := (request old style ids h state).snapshot
            let checked ← SignedBallot.verifyBound snapshot (DefinitionBallot.policy current)
              Audit.work ⟨item.credential,entry,item.header,item.parts⟩ h bound
            require (checked.originOK leaf.credentialId) "credential.type"
            match admitted : Admission.step current.policy.replacement old.admission
                (.ballot h.revision) with
            | .error e => throw e
            | .ok final =>
              have same : checked.header = h := Except.ok.inj (checked.bound.symm.trans bound)
              have styled := eq_of_beq (List.find?_some
                (p := fun s : Definition.Style => s.ballot.id == leaf.styleId) listed)
              return Audit.update table h.handle old found named old.current final
                ⟨bound, state, rfl, ⟨⟨state, style, List.mem_of_find?_eq_some listed, styled,
                  assigned, checked, same⟩⟩, admitted⟩
          else throw "ballot.style"
      else throw "ballot.handle"
  else throw "ballot.state"

variable {current : Definition.Election} {ids : List Digest} {entry : LogEntry}
  {item : LockedLog.Earlier} {h : BallotHeader} {old next : Audit.Account c styles}
  {table : Audit.Accounts c styles}

theorem Ballot.revision (ok : Ballot current ids entry item h old next) :
    h.revision.toNat = old.admission.ballots + 1 := by
  have admitted := ok.2.2.2.2
  simp only [Admission.step] at admitted
  split at admitted
  · cases admitted
  · exact Decidable.not_not.mp (by assumption)

theorem Ballot.credential (ok : Ballot current ids entry item h old next) :
    h.credentialId = old.current.id := by
  obtain ⟨v⟩ := ok.2.2.2.1
  rw [← v.same]
  exact v.checked.current

theorem Ballot.styled (ok : Ballot current ids entry item h old next) :
    h.styleId = old.registration.leaf.styleId := by
  obtain ⟨v⟩ := ok.2.2.2.1
  have verified := v.checked.verified
  unfold DraftBallot.checkParts at verified
  iterate 6 obtain ⟨_, _, verified⟩ := Profile.Checked.bind_ok.mp verified
  obtain ⟨u, style, _⟩ := Profile.Checked.bind_ok.mp verified
  cases u
  exact (congrArg BallotHeader.styleId v.same.symm).trans
    ((BallotPart.checkStyle_ok style).1.trans v.styled)

theorem Verified.part (v : Verified current ids entry item h old)
    {i : Nat} {shape : ContestShape} {part : Bytes}
    (atShape : v.style.ballot.contests[i]? = some shape)
    (atPart : item.parts[i]? = some part) :
    ∃ digest, h.parts.val[i]? = some (shape.id, digest) ∧
      sha part = digest.val ∧ ContestProof.verify shape Audit.work
        (BallotHeader.binding (ElectionContext.state c.history.code ids) h).digest
        c.history.keys.joint digest part = .ok () := by
  have parts := DraftBallot.checkParts_at v.checked.verified atShape atPart
  rw [v.same] at parts
  exact parts

/-- Project surviving part references for this registration. The caller
    supplies the authenticated final view and selects the counted ballot. -/
def select {mode : Definition.Mode} (view : DefinitionTimeline.View mode)
    (u : Audit.Updated table h.handle (Ballot current ids entry item h)) :
    Check (List (Token × Digest)) :=
  DefinitionSelection.select view u.old.registration.leaf h

end SafeVote.Format2.AmendedAccount
