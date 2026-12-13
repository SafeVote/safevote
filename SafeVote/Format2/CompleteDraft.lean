import SafeVote.Format2.AuthenticatedDraft

/-! # Rejoin a platform signature to the exact reviewed draft

The platform supplies the signature. Rebuild the row and use the public
admission check on the same prefix. Its temporary table is discarded.
A successful result is a candidate, never a receipt or reservation. -/
namespace SafeVote.Format2.CompleteDraft
open Profile DraftBallot

variable {s : Snapshot} {c : LockedLog.Config} {styles : List Definition.Style}

def row (d : Reviewed s Audit.work) (h : BallotHeader) : LogEntry :=
  ⟨.of "ballot-header", s.version, true, tracker d,
    ContestProof.digest (BallotHeader.codec.encode h), h.publicFields⟩

def item (d : Reviewed s Audit.work) (credential : Bytes) (h : BallotHeader) : LockedLog.Earlier :=
  ⟨BallotHeader.codec.encode h, credential, d.val.parts⟩

def Possible (table : Audit.Accounts c styles) (current : Definition.Election)
    (ids : List Digest) (entry : LogEntry) (body : LockedLog.Earlier) (h : BallotHeader) : Prop :=
  Nonempty (Audit.Updated table h.handle (AmendedAccount.Ballot current ids entry body h))

attribute [local irreducible] Possible in
structure Candidate (table : Audit.Accounts c styles) (current : Definition.Election)
    (ids : List Digest) (d : Reviewed s Audit.work) (credential signature : Bytes) where
  header : BallotHeader
  attached : withSignature d signature = .ok header
  possible : Possible table current ids (row d header) (item d credential header) header

private theorem sameHeader {d : Reviewed s Audit.work} {signature : Bytes} {h decoded : BallotHeader}
    {version : UInt64} {code : Digest} {entry : LogEntry}
    (attached : withSignature d signature = .ok h)
    (bound : BallotHeader.bind version code entry (BallotHeader.codec.encode h) = .ok decoded) :
    h = decoded := by
  have size := (withSignature_ok attached).1
  unfold headerLimit at size
  exact BallotHeader.codec.encode_injective (by omega) (BallotHeader.bind_ok bound).2.2.2.2.1

private def check (table : Audit.Accounts c styles) (current : Definition.Election)
    (ids : List Digest) (d : Reviewed s Audit.work) (credential signature : Bytes) :
    Check (Candidate table current ids d credential signature) := do
  match attached : withSignature d signature with
  | .error code => throw code
  | .ok h =>
    let entry := row d h
    let body := item d credential h
    match bound : BallotHeader.bind c.version c.history.code entry body.header with
    | .error code => throw code
    | .ok decoded =>
      have eq : h = decoded := sameHeader attached bound
      have linked : BallotHeader.bind c.version c.history.code entry body.header = .ok h :=
        bound.trans (congrArg Except.ok eq.symm)
      let updated ← AmendedAccount.ballot table current ids entry body h linked
      return ⟨h, attached, ⟨updated⟩⟩

variable {table : Audit.Accounts c styles} {current : Definition.Election}
    {ids : List Digest} {d : Reviewed s Audit.work} {credential signature : Bytes}

def Candidate.entry (p : Candidate table current ids d credential signature) := row d p.header
def Candidate.body (p : Candidate table current ids d credential signature) := item d credential p.header

theorem Candidate.bound (p : Candidate table current ids d credential signature) :
    p.body.parts = d.val.parts ∧ p.body.credential = credential ∧ p.entry.id = tracker d ∧
    p.header.signature.val = signature ∧
    BallotHeader.signingInput s.version s.election p.header = signingInput d :=
  ⟨rfl, rfl, rfl, (withSignature_ok p.attached).2.1, (withSignature_ok p.attached).2.2.2⟩

theorem Candidate.admissible (p : Candidate table current ids d credential signature) :
    ∃ old, table[p.header.handle.val]? = some old ∧
      p.header.revision.toNat = old.admission.ballots + 1 ∧
      p.header.credentialId = old.current.id ∧ p.header.styleId = old.registration.leaf.styleId ∧
      Nonempty (AmendedAccount.Verified current ids p.entry p.body p.header old) := by
  obtain ⟨u⟩ := p.possible
  exact ⟨u.old, u.found, u.checked.revision, u.checked.credential, u.checked.styled,
    u.checked.2.2.2.1⟩

/-- A caller cannot replace the credential, policy, account table,
    election, parts or revision when the platform returns a signature. -/
def finish {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credentialBody : Bytes}
    (a : AuthenticatedDraft.Authorized v handle credentialBody)
    (draft : Reviewed a.snapshot Audit.work) (signature : Bytes) :
    Check (Candidate v.final (AuthenticatedDraft.current v) v.timeline.view.ids
      draft credentialBody signature) :=
  check v.final (AuthenticatedDraft.current v) v.timeline.view.ids draft credentialBody signature

private theorem platform_signed {s policy budget e} (c : SignedBallot.Checked s policy budget e)
    (unsupported : Credential.read policy.allowed policy.authorities s.binding.credentialId
      e.credentialBody = .error "class.unsupported") :
    WebAuthnPreview.verify WebAuthnPolicy.testRp s.binding.credentialId e.entry.id
      e.credentialBody c.header.signature.val = .ok () := by
  cases c.auth with
  | hybrid key read _ => exact nomatch read.symm.trans unsupported
  | platform _ _ _ signed => exact signed

/-- A completed candidate passed its authorized credential's signature check:
both composite components sign the message, or the platform signs its tracker. -/
theorem signed {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credentialBody : Bytes}
    (a : AuthenticatedDraft.Authorized v handle credentialBody)
    {draft : Reviewed a.snapshot Audit.work}
    (p : Candidate v.final (AuthenticatedDraft.current v) v.timeline.view.ids
      draft credentialBody signature) :
    a.signatureOK (signingInput draft) (tracker draft) signature := by
  obtain ⟨u⟩ := p.possible
  obtain ⟨verified⟩ := u.checked.2.2.2.1
  have same := verified.same
  have pos : p.header.credentialId = a.old.current.id := by
    have ok := p.attached
    unfold withSignature at ok
    split at ok
    · split at ok
      · cases ok
      · dsimp only at ok
        split at ok
        · exact (congrArg BallotHeader.credentialId (Except.ok.inj ok).symm).trans
            (a.positions draft).2.1
        · cases ok
    · cases ok
  have active := verified.checked.current
  rw [same, pos] at active
  have auth := a.authority
  cases kind : a.credential with
  | hybrid key =>
    rw [kind] at auth
    have sig := verified.checked.hybrid_signed (key := key) (by
      rw [← active]
      exact auth)
    unfold SignedBallot.signatureOK SignedBallot.signatureAt at sig
    rw [same, p.bound.2.2.2.1] at sig
    simp only [AuthenticatedDraft.Authorized.signatureOK, kind]
    rw [← p.bound.2.2.2.2]
    exact sig
  | platform key =>
    rw [kind] at auth
    have sig := platform_signed verified.checked (by
      rw [← active]
      exact auth.1)
    rw [same, p.bound.2.2.2.1, ← active] at sig
    simpa only [AuthenticatedDraft.Authorized.signatureOK, kind, row, item] using sig

/-- Successful attachment, header binding and the actual account transition
    suffice to construct a candidate. This makes no claim about publication. -/
theorem check_success {h : BallotHeader}
    (attached : withSignature d signature = .ok h)
    (bound : BallotHeader.bind c.version c.history.code (row d h)
      (item d credential h).header = .ok h)
    (updated : ∃ next, AmendedAccount.ballot table current ids
      (row d h) (item d credential h) h bound = .ok next) :
    ∃ p, check table current ids d credential signature = .ok p := by
  unfold check
  split
  · rename_i fail
    exact nomatch attached.symm.trans fail
  · rename_i actual linked
    have eq := Except.ok.inj (linked.symm.trans attached)
    subst actual
    dsimp only
    split
    · rename_i fail
      exact nomatch bound.symm.trans fail
    · obtain ⟨next, ran⟩ := updated
      rw [ran]
      exact ⟨_, rfl⟩

end SafeVote.Format2.CompleteDraft
