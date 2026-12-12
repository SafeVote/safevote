import SafeVote.Format2.RollEvidence
import SafeVote.Format2.WebAuthnPreview

/-! # Credential succession for one public handle (§5.4)

Inputs are the complete, separately authenticated projection of roll changes
for this handle before the ballot. Checking issuer and reviewer signatures,
and proving that no row was omitted, belong to the log replay. Definition
amendments affect H_A separately and cannot replace a voter credential. -/

namespace SafeVote.Format2.Roll
open Profile Cbor

inductive Effect where
  | keepEarlier
  | voidEarlier
  deriving DecidableEq

structure Change where
  position : UInt64
  handle : Digest
  oldId : Digest
  newId : Digest
  newBody : Bytes
  effect : Effect
  /-- Projected from the reason covered by both roll-amendment signatures. -/
  deviceChange : Bool := false

structure Context where
  history : BallotContext.History
  units : List Token
  style : BallotStyle
  version : UInt64
  revision : UInt64
  position : UInt64
  policy : SignedBallot.Policy
  allowVoid : Bool

structure Current where
  id : Digest
  /-- First possible position for the next change, in natural numbers. -/
  next : Nat
  /-- Ballots before this change are void. A subsequent keep cannot undo it. -/
  voidBefore : Option UInt64

def Current.advance (s : Current) (c : Change) : Current :=
  ⟨c.newId, c.position.toNat + 1, match c.effect with
    | .keepEarlier => s.voidBefore
    | .voidEarlier => some c.position⟩

/-- Hybrid and platform replacements carry the evidence required by their
    own credential suite. The test RP is fixed by the signed definition. -/
inductive ReplacementKey (policy : SignedBallot.Policy) (c : Change) where
  | hybrid (key : Credential)
      (checked : Credential.read policy.allowed policy.authorities c.newId c.newBody = .ok key)
  | platform (key : Bytes) (allowed : (.of "webauthn-es256" : Token) ∈ policy.allowed)
      (keep : c.effect = .keepEarlier) (device : c.deviceChange = true) (changed : c.oldId ≠ c.newId)
      (checked : WebAuthnPreview.readKey WebAuthnPolicy.testRp c.newId c.newBody = .ok key)

def replacementKey (policy : SignedBallot.Policy) (c : Change) : Check (ReplacementKey policy c) :=
  match hybrid : Credential.read policy.allowed policy.authorities c.newId c.newBody with
  | .ok key => .ok (.hybrid key hybrid)
  | .error reason =>
    -- The hybrid reader returns this code only for the explicit platform tag.
    if reason = "class.unsupported" then
      if allowed : (.of "webauthn-es256" : Token) ∈ policy.allowed then
        if action : c.effect = .keepEarlier ∧ c.deviceChange = true ∧ c.oldId ≠ c.newId then
          match checked : WebAuthnPreview.readKey WebAuthnPolicy.testRp c.newId c.newBody with
          | .ok key => .ok (.platform key allowed action.1 action.2.1 action.2.2 checked)
          | .error _ => .error "amend.credential"
        else .error "amend.credential"
      else .error "amend.credential"
    else .error "amend.credential"

structure ValidChange (ctx : Context) (handle : Digest) (s : Current) (c : Change) : Prop where
  ordered : s.next ≤ c.position.toNat ∧ c.position < ctx.position
  replaces : c.handle = handle ∧ c.oldId = s.id
  permitted : c.effect = .voidEarlier → ctx.allowVoid = true
  authorized : ∃ key, replacementKey ctx.policy c = .ok key

inductive Chain (ctx : Context) (handle : Digest) : Current → List Change → Current → Prop where
  | done (s) : Chain ctx handle s [] s
  | step {s c cs final} : ValidChange ctx handle s c →
      Chain ctx handle (s.advance c) cs final → Chain ctx handle s (c :: cs) final

/-- The continuation is a proof and is erased at runtime. The executable
    advances in tail position even on a long public history. -/
private def walk (ctx : Context) (handle : Digest) (start : Current) (all : List Change)
    (s : Current) (changes : List Change)
    (extend : ∀ endState, Chain ctx handle s changes endState → Chain ctx handle start all endState) :
    Check { final // Chain ctx handle start all final } :=
  match changes with
  | [] => .ok ⟨s, extend s (.done s)⟩
  | c :: cs =>
    if ordered : s.next ≤ c.position.toNat ∧ c.position < ctx.position then
      if replaces : c.handle = handle ∧ c.oldId = s.id then
        if permitted : c.effect = .voidEarlier → ctx.allowVoid = true then
          match authorized : replacementKey ctx.policy c with
          | .error _ => .error "amend.credential"
          | .ok key =>
            walk ctx handle start all (s.advance c) cs fun t rest =>
              extend t (.step ⟨ordered, replaces, permitted, key, authorized⟩ rest)
        else .error "amend.effect"
      else .error "amend.credential"
    else .error "amend.credential"

def replay (ctx : Context) (handle : Digest) (s : Current) (changes : List Change) :
    Check { final // Chain ctx handle s changes final } :=
  walk ctx handle s changes s changes fun _ h => h

/-- The indexed scan consumes one credential change at a time. A checked
    singleton chain fixes the exact return value of the executable replay. -/
theorem Chain.replay_single {ctx : Context} {handle : Digest} {start last : Current}
    {change : Change} (chain : Chain ctx handle start [change] last) :
    replay ctx handle start [change] = .ok ⟨last, chain⟩ := by
  cases chain with
  | step valid done =>
    cases done
    unfold replay
    rw [walk, dite_eq_left valid.ordered, dite_eq_left valid.replaces, dite_eq_left valid.permitted]
    obtain ⟨_, key⟩ := valid.authorized
    split
    · rename_i _ bad
      cases key.symm.trans bad
    · rfl

def initial (l : Leaf) : Current := ⟨l.credentialId, 0, none⟩

structure Resolved (ctx : Context) (path : Path) (changes : List Change) where
  member : Member ctx.units ctx.history.rollHeadDigest path
  styled : member.leaf.styleId = ctx.style.id
  current : Current
  chain : Chain ctx member.leaf.handle (initial member.leaf) changes current

def resolveMember (ctx : Context) {path : Path}
    (m : Member ctx.units ctx.history.rollHeadDigest path) (changes : List Change) :
    Check (Resolved ctx path changes) := do
  if styled : m.leaf.styleId = ctx.style.id then
    let current ← replay ctx m.leaf.handle (initial m.leaf) changes
    return ⟨m, styled, current.val, current.property⟩
  else throw "ballot.style"

def resolve (ctx : Context) (path : Path) (changes : List Change) :
    Check (Resolved ctx path changes) := do
  resolveMember ctx (← checkPath ctx.units ctx.history.rollHeadDigest path) changes

variable {ctx : Context} {path : Path} {changes : List Change}

def Resolved.request (r : Resolved ctx path changes) : BallotContext.Request :=
  ⟨ctx.history, ctx.version, ctx.style, r.member.leaf.handle, r.current.id, ctx.revision⟩

structure Checked (context : Context) (p : Path) (cs : List Change)
    (budget : ContestRandomness.Budget) (e : SignedBallot.Evidence) where
  resolved : Resolved context p cs
  ballot : SignedBallot.Checked resolved.request.snapshot context.policy budget e
  origin : ballot.originOK resolved.member.leaf.credentialId = true

def Resolved.verifyBallot (r : Resolved ctx path changes) (budget : ContestRandomness.Budget)
    (e : SignedBallot.Evidence) : Check (Checked ctx path changes budget e) := do
  let signed ← SignedBallot.verify r.request.snapshot ctx.policy budget e
  if origin : signed.originOK r.member.leaf.credentialId = true then
    return ⟨r, signed, origin⟩
  throw "credential.type"

def verify (context : Context) (p : Path) (cs : List Change)
    (budget : ContestRandomness.Budget) (e : SignedBallot.Evidence) :
    Check (Checked context p cs budget e) := do
  let r ← resolve context p cs
  r.verifyBallot budget e

/-- The actual signed credential id is the endpoint of a checked chain
    starting at the proven leaf. With no changes this is the original id. -/
theorem Checked.succession {budget : ContestRandomness.Budget} {e : SignedBallot.Evidence}
    (c : Checked ctx path changes budget e) :
    c.ballot.header.credentialId = c.resolved.current.id ∧
    Chain ctx c.resolved.member.leaf.handle (initial c.resolved.member.leaf)
      changes c.resolved.current ∧
    (changes = [] → c.ballot.header.credentialId = c.resolved.member.leaf.credentialId) := by
  refine ⟨c.ballot.current, c.resolved.chain, ?_⟩
  intro empty
  have same : ∀ {s t : Current}, Chain ctx c.resolved.member.leaf.handle s [] t → t = s := by
    intro s t chain
    cases chain
    rfl
  subst changes
  have first := same c.resolved.chain
  exact (show c.ballot.header.credentialId = c.resolved.current.id from c.ballot.current).trans
    (congrArg Current.id first)

private theorem checkedStep {x : Check Unit} {f : Unit → Check Unit}
    (h : (x >>= f) = .ok ()) : x = .ok () ∧ f () = .ok () := by
  cases x with
  | error e => cases h
  | ok u => exact ⟨rfl, h⟩

private theorem required {b : Bool} {reason : String} (h : require b reason = .ok ()) :
    b = true := by
  cases b <;> simp_all [require]

/-- The signed header uses the included handle and style. Its contest list
    is the complete ordered list of the supplied effective style. -/
theorem Checked.identity {budget : ContestRandomness.Budget} {e : SignedBallot.Evidence}
    (c : Checked ctx path changes budget e) :
    c.ballot.header.handle = c.resolved.member.leaf.handle ∧
    c.ballot.header.styleId = c.resolved.member.leaf.styleId ∧
    c.ballot.header.parts.val.map Prod.fst = ctx.style.contests.map ContestShape.id ∧
    c.ballot.header.revision = ctx.revision ∧
    c.ballot.header.state.toNat = ctx.history.amendments.length := by
  have ok := c.ballot.verified
  unfold DraftBallot.checkParts at ok
  have afterCap := (checkedStep (checkedStep ok).2).2
  obtain ⟨handle, rest⟩ := checkedStep afterCap
  obtain ⟨state, rest⟩ := checkedStep rest
  obtain ⟨revision, rest⟩ := checkedStep (checkedStep rest).2
  have style := BallotPart.checkStyle_ok (checkedStep rest).1
  exact ⟨eq_of_beq (required handle), style.1.trans c.resolved.styled.symm,
    style.2.1, eq_of_beq (required revision),
    (congrArg UInt64.toNat (eq_of_beq (required state))).trans c.resolved.request.state_eq⟩

end SafeVote.Format2.Roll
