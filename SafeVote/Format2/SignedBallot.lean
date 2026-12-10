import SafeVote.Format2.BallotContext
import SafeVote.Format2.Credential
import SafeVote.Sig

/-! # Draft public-tag hybrid ballot verification (§§5.2–5.3 and 6)

The snapshot, allowed credential types and authority keys come from the
independently authenticated election at this position. This checker cannot
establish the roll or admission history. It does not accept bare passkey
assertions under a hybrid key. -/

namespace SafeVote.Format2.SignedBallot
open Profile Cbor

structure Policy where
  allowed : List Token
  authorities : List Bytes

structure Evidence where
  credentialBody : Bytes
  entry : LogEntry
  headerBody : Bytes
  parts : List Bytes

def context : Bytes := "sv2/mldsa65-p384/ballot-header".toUTF8

abbrev algorithm := Sig.Composite.MLDSA65_ECDSA_P384_SHA512

def signatureOK (s : DraftBallot.Snapshot) (credential : Credential) (h : BallotHeader) : Bool :=
  Sig.verify (.composite algorithm) credential.pub.val
    (BallotHeader.signingInput s.version s.election h) h.signature.val context

/-- Evidence carried by a successful verification. The header was bound to
    the supplied log entry. Its credential and proof checks use the same
    election, revision and ordered public bodies. -/
structure Checked (s : DraftBallot.Snapshot) (policy : Policy)
    (budget : ContestRandomness.Budget) (e : Evidence) where
  header : BallotHeader
  credential : Credential
  bound : BallotHeader.bind s.version s.election e.entry e.headerBody = .ok header
  current : header.credentialId = s.binding.credentialId
  eligibleKey : Credential.read policy.allowed policy.authorities
    s.binding.credentialId e.credentialBody = .ok credential
  signed : signatureOK s credential header = true
  verified : DraftBallot.checkParts s budget header e.parts = .ok ()

/-- Reuse a header only with a successful binding for this version,
    election, entry and body. Refuse a substituted credential before signature work. -/
def verifyBound (s : DraftBallot.Snapshot) (policy : Policy) (budget : ContestRandomness.Budget)
    (e : Evidence) (h : BallotHeader)
    (bound : BallotHeader.bind s.version s.election e.entry e.headerBody = .ok h) :
    Check (Checked s policy budget e) := do
  require (h.handle == s.binding.handle) "ballot.handle"
  require (h.state == s.state) "ballot.state"
  if current : h.credentialId = s.binding.credentialId then
    match used : Credential.read policy.allowed policy.authorities
        s.binding.credentialId e.credentialBody with
    | .error code => throw code
    | .ok credential =>
      if signed : signatureOK s credential h = true then
        match parts : DraftBallot.checkParts s budget h e.parts with
        | .error code => throw code
        | .ok () => return ⟨h, credential, bound, current, used, signed, parts⟩
      else throw "ballot.signature"
  else throw "ballot.credential"

def verify (s : DraftBallot.Snapshot) (policy : Policy) (budget : ContestRandomness.Budget)
    (e : Evidence) : Check (Checked s policy budget e) :=
  match bound : BallotHeader.bind s.version s.election e.entry e.headerBody with
  | .error code => .error code
  | .ok h => verifyBound s policy budget e h bound

variable {s : DraftBallot.Snapshot} {policy : Policy} {budget : ContestRandomness.Budget}
  {e : Evidence}

/-- Reusing a successful binding preserves the entire result, including
    the precise refusal if any later check fails. -/
theorem verifyBound_eq_verify {h : BallotHeader}
    (bound : BallotHeader.bind s.version s.election e.entry e.headerBody = .ok h) :
    verifyBound s policy budget e h bound = verify s policy budget e := by
  unfold verify
  split
  · rename_i failed
    rw [bound] at failed
    contradiction
  · rename_i found
    cases Except.ok.inj (found.symm.trans bound)
    rfl

/-- The signature verifier consumed the full signing input whose hash is
    the tracker. Neither a signature nor a tracker alone signs a ballot. -/
theorem Checked.tracker (c : Checked s policy budget e) :
    e.entry.id.val = sha (BallotHeader.signingInput s.version s.election c.header) ∧
    c.header.signature.val.size = 3405 ∧
    Sig.Composite.VerifyFixed algorithm [] c.credential.pub.val
      (BallotHeader.signingInput s.version s.election c.header) c.header.signature.val context = true :=
  ⟨(BallotHeader.bind_ok c.bound).2.2.2.2.2.2.1,
   (Sig.size_of_composite (algorithm := algorithm) c.signed).2, c.signed⟩

/-- The exact credential body and both authorized key components belong to
    the id that the verified header names. The policy comes from the caller. -/
theorem Checked.pinned (c : Checked s policy budget e) :
    sha e.credentialBody = c.header.credentialId.val ∧
    e.credentialBody = Credential.codec.encode c.credential ∧
    Credential.Authorized policy.allowed policy.authorities c.credential := by
  rw [c.current]
  exact Credential.read_ok c.eligibleKey

/-- Both primitive checks are required for the same message representative.
    This theorem connects the checks. Correctness of the primitives themselves
    is a separate obligation. -/
theorem Checked.both (c : Checked s policy budget e) :
    let pk := c.credential.pub.val
    let sig := c.header.signature.val
    let msg := BallotHeader.signingInput s.version s.election c.header
    let rep := Sig.Composite.representative algorithm msg context
    Sig.MlDsa.Verify algorithm.MLDSA (pk.extract 0 1952) rep
      (sig.extract 0 3309) algorithm.Label.toUTF8 = true ∧
    ∃ Q r v, algorithm.Trad.curve.decodePoint ((pk.extract 1952 pk.size).extract 0 97) = some Q ∧
      algorithm.Trad.curve.decodeFixed ((sig.extract 3309 sig.size).extract 0 96) = some (r, v) ∧
      algorithm.Trad.curve.verify algorithm.Trad.Hash Q rep r v = true :=
  ⟨Sig.Composite.mldsa_of_VerifyFixed c.tracker.2.2,
   Sig.Composite.ecdsa_of_VerifyFixed c.tracker.2.2⟩

end SafeVote.Format2.SignedBallot
