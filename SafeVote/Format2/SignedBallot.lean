import SafeVote.Format2.BallotContext
import SafeVote.Format2.WebAuthnPreview
import SafeVote.Sig

/-! # Ballot signature verification (§§5.2–5.3 and 6)

The snapshot, allowed credential types and authority keys come from the
authenticated election at this position. A hybrid credential signs the full
header signing input. The test platform profile signs its tracker through
the election's approved relying party. -/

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

/-- Hybrid signature on the header, independent of contest arithmetic. -/
def signatureAt (version : UInt64) (election : Digest) (credential : Credential) (h : BallotHeader) : Bool :=
  Sig.verify (.composite algorithm) credential.pub.val
    (BallotHeader.signingInput version election h) h.signature.val context

def signatureOK (s : DraftBallot.Snapshot) (credential : Credential) (h : BallotHeader) : Bool :=
  signatureAt s.version s.election credential h

/-- Each credential family attests to the same header under its own signature rule. -/
inductive AuthenticationAt (version : UInt64) (election credentialId : Digest)
    (policy : Policy) (e : Evidence) (header : BallotHeader) : Type where
  | hybrid (key : Credential)
      (read : Credential.read policy.allowed policy.authorities credentialId
        e.credentialBody = .ok key)
      (signed : Sig.verify (.composite algorithm) key.pub.val
        (BallotHeader.signingInput version election header) header.signature.val context = true)
  | platform
      (unsupported : Credential.read policy.allowed policy.authorities credentialId
        e.credentialBody = .error "class.unsupported")
      (allowed : "webauthn-es256" ∈ policy.allowed.map Subtype.val)
      (pinned : sha e.credentialBody = credentialId.val)
      (signed : WebAuthnPreview.verify WebAuthnPolicy.testRp credentialId e.entry.id
        e.credentialBody header.signature.val = .ok ())

abbrev Authentication (s : DraftBallot.Snapshot) :=
  AuthenticationAt s.version s.election s.binding.credentialId

structure Checked (s : DraftBallot.Snapshot) (policy : Policy)
    (budget : ContestRandomness.Budget) (e : Evidence) where
  header : BallotHeader
  bound : BallotHeader.bind s.version s.election e.entry e.headerBody = .ok header
  current : header.credentialId = s.binding.credentialId
  auth : Authentication s policy e header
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
    let finish (auth : Authentication s policy e h) : Check (Checked s policy budget e) :=
      match parts : DraftBallot.checkParts s budget h e.parts with
      | .error code => .error code
      | .ok () => .ok ⟨h, bound, current, auth, parts⟩
    match used : Credential.read policy.allowed policy.authorities
        s.binding.credentialId e.credentialBody with
    | .ok key =>
      if signed : signatureOK s key h = true then finish (.hybrid key used signed)
      else throw "ballot.signature"
    | .error code =>
      if platform : code = "class.unsupported" then
        if allowed : "webauthn-es256" ∈ policy.allowed.map Subtype.val then
          match signed : WebAuthnPreview.verify WebAuthnPolicy.testRp s.binding.credentialId
              e.entry.id e.credentialBody h.signature.val with
          | .error why => throw why
          | .ok () => finish (.platform (platform ▸ used) allowed (WebAuthnPreview.verify_digest signed) signed)
        else throw code
      else throw code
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

theorem Checked.trackerDigest (c : Checked s policy budget e) :
    e.entry.id.val = sha (BallotHeader.signingInput s.version s.election c.header) :=
  (BallotHeader.bind_ok c.bound).2.2.2.2.2.2.1

theorem Checked.pinnedDigest (c : Checked s policy budget e) :
    sha e.credentialBody = c.header.credentialId.val := by
  rw [c.current]
  cases c.auth with
  | hybrid _ read _ => exact (Credential.read_ok read).1
  | platform _ _ pinned _ => exact pinned

/-- Successful reading of the hybrid key uniquely selects the hybrid signature guarantee. -/
theorem Checked.hybrid_signed (c : Checked s policy budget e) {key : Credential}
    (read : Credential.read policy.allowed policy.authorities s.binding.credentialId
      e.credentialBody = .ok key) : signatureOK s key c.header = true := by
  cases c.auth with
  | hybrid _ used signed =>
    cases Except.ok.inj (used.symm.trans read)
    exact signed
  | platform unsupported _ _ _ => exact nomatch read.symm.trans unsupported

/-- The complete hybrid signing input hashes to the bound tracker. -/
theorem Checked.tracker (c : Checked s policy budget e) {key : Credential}
    (read : Credential.read policy.allowed policy.authorities s.binding.credentialId
      e.credentialBody = .ok key) :
    e.entry.id.val = sha (BallotHeader.signingInput s.version s.election c.header) ∧
    c.header.signature.val.size = 3405 ∧
    Sig.Composite.VerifyFixed algorithm [] key.pub.val
      (BallotHeader.signingInput s.version s.election c.header) c.header.signature.val context = true :=
  by
    have signed : Sig.verify (.composite algorithm) key.pub.val
        (BallotHeader.signingInput s.version s.election c.header) c.header.signature.val context = true :=
      c.hybrid_signed read
    exact ⟨c.trackerDigest, (Sig.size_of_composite signed).2, signed⟩

/-- Canonical hybrid credential bytes and both authorized key components. -/
theorem Checked.pinned (c : Checked s policy budget e) {key : Credential}
    (read : Credential.read policy.allowed policy.authorities s.binding.credentialId
      e.credentialBody = .ok key) :
    sha e.credentialBody = c.header.credentialId.val ∧
    e.credentialBody = Credential.codec.encode key ∧
    Credential.Authorized policy.allowed policy.authorities key :=
  ⟨c.pinnedDigest, (Credential.read_ok read).2⟩

/-- Both primitive checks are required for the same message representative.
    This theorem connects the checks. Correctness of the primitives themselves
    is a separate obligation. -/
theorem Checked.both (c : Checked s policy budget e) {key : Credential}
    (read : Credential.read policy.allowed policy.authorities s.binding.credentialId
      e.credentialBody = .ok key) :
    let pk := key.pub.val
    let sig := c.header.signature.val
    let msg := BallotHeader.signingInput s.version s.election c.header
    let rep := Sig.Composite.representative algorithm msg context
    Sig.MlDsa.Verify algorithm.MLDSA (pk.extract 0 1952) rep
      (sig.extract 0 3309) algorithm.Label.toUTF8 = true ∧
    ∃ Q r v, algorithm.Trad.curve.decodePoint ((pk.extract 1952 pk.size).extract 0 97) = some Q ∧
      algorithm.Trad.curve.decodeFixed ((sig.extract 3309 sig.size).extract 0 96) = some (r, v) ∧
      algorithm.Trad.curve.verify algorithm.Trad.Hash Q rep r v = true :=
  ⟨Sig.Composite.mldsa_of_VerifyFixed (c.tracker read).2.2,
   Sig.Composite.ecdsa_of_VerifyFixed (c.tracker read).2.2⟩

/-- A Merkle path proves an initial ID without supplying its credential body.
    A platform assertion can be used only after a change of that ID. Indexed
    replay also checks the original hybrid body at registration. -/
def Checked.originOK (c : Checked s policy budget e) (initial : Digest) : Bool :=
  match c.auth with
  | .hybrid .. => true
  | .platform .. => c.header.credentialId != initial

theorem Checked.initial_hybrid (c : Checked s policy budget e)
    (valid : c.originOK c.header.credentialId = true) :
    ∃ key, Credential.read policy.allowed policy.authorities s.binding.credentialId
      e.credentialBody = .ok key ∧ signatureOK s key c.header = true := by
  unfold originOK at valid
  split at valid
  · rename_i key read signed _
    exact ⟨key, read, signed⟩
  · simp at valid

end SafeVote.Format2.SignedBallot
