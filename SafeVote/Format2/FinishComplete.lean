import SafeVote.Format2.PrepareComplete
import SafeVote.Format2.CompleteDraft
/-! # Signed ballot completion on an unchanged witnessed history

Work backward from the public admission check to the exact authorized
account, credential and style. Completion does not query the clock or
another replica. These are statements about the same verified prefix. -/

namespace SafeVote.Format2.BallotHeader
open Cbor Profile

private theorem reference_depth (rs : List (Token × Digest)) :
    depths (rs.map (fun p => .array [.text p.1.val, .bytes p.2.val])) ≤ 1 := by
  induction rs with
  | nil => decide
  | cons r rs ih =>
    rw [List.map_cons, depths_cons]
    exact Nat.max_le.mpr ⟨by simp [Value.depth, depths], ih⟩

theorem depth_bound (h : BallotHeader) : (codec.enc h).depth ≤ 16 := by
  change (Value.array [.array [.text "public", .bytes h.handle.val],
    .bytes h.credentialId.val, .uint h.state, .uint h.revision, .text h.styleId.val,
    .array (h.parts.val.map (fun p => .array [.text p.1.val, .bytes p.2.val])),
    .bytes h.signature.val]).depth ≤ 16
  have depth := reference_depth h.parts.val
  simp only [Value.depth, depths] at *
  omega

theorem bind_canonical {version : UInt64} {election : Digest} {entry : LogEntry}
    {h : BallotHeader} (critical : entry.critical = true)
    (name : entry.rowType.val = "ballot-header") (ver : entry.version = version)
    (size : (codec.encode h).size ≤ headerLimit)
    (body : entry.bodyDigest.val = sha (codec.encode h))
    (id : entry.id.val = sha (signingInput version election h))
    (fields : entry.publicFields = h.publicFields) :
    bind version election entry (codec.encode h) = .ok h := by
  have reads := codec.decode_encode (limits := ⟨16, headerLimit⟩) (by decide) h (depth_bound h) size
  simp [bind, critical, name, ver, Nat.not_lt_of_ge size, body, reads, id, fields]
  change (h.handle.val == h.handle.val && h.credentialId.val == h.credentialId.val &&
    h.state == h.state && h.revision == h.revision) = true
  simp

end SafeVote.Format2.BallotHeader

namespace SafeVote.Format2.AuthenticatedDraft
open Profile

variable {pin code : Digest} {x : AdmissionWire.Input}
  {v : AdmissionReport.Checked .test pin code x false}
  {handle : Digest} {credentialBody : Bytes}

theorem authorize_style {a : Authorized v handle credentialBody}
    (ok : authorize v handle credentialBody = .ok a) :
    (current v).styles.find? (fun s : Definition.Style =>
      s.ballot.id == a.old.registration.leaf.styleId) = some a.style := by
  unfold authorize at ok
  split at ok
  · cases ok
  dsimp only at ok
  split at ok
  case isFalse => cases ok
  split at ok
  · cases ok
  rename_i style listed
  split at ok
  case isFalse => cases ok
  split at ok
  · cases ok
  split at ok
  case isFalse => cases ok
  split at ok
  case isFalse => cases ok
  split at ok
  · cases ok
  cases ok
  exact listed

/-- Rechecking this account at the authorized revision reconstructs the
    exact snapshot used for private review. -/
theorem Authorized.request_snapshot (a : Authorized v handle credentialBody)
    (h : BallotHeader) (state : h.state.toNat = v.timeline.view.ids.length)
    (rev : h.revision = a.revision) :
    (AmendedAccount.request a.old a.style v.timeline.view.ids h state).snapshot = a.snapshot := by
  apply congrArg BallotContext.Request.snapshot
  unfold AmendedAccount.request Authorized.request
  rw [a.named, rev]
  rfl

end SafeVote.Format2.AuthenticatedDraft

namespace SafeVote.Format2.SignedBallot
open Profile

theorem Checked.originOK_of_hybrid (c : Checked s policy budget e) (initial : Digest)
    {key : Credential} (read : Credential.read policy.allowed policy.authorities
      s.binding.credentialId e.credentialBody = .ok key) : c.originOK initial = true := by
  unfold originOK
  split
  · rfl
  · rename_i unsupported _ _ _ _
    exact nomatch read.symm.trans unsupported

end SafeVote.Format2.SignedBallot

namespace SafeVote.Format2.AmendedAccount
open Cbor Profile

/-- A bound, signed ballot passes the account transition when the active
    style is assigned and the replacement policy allows this revision. -/
theorem ballot_success {c : LockedLog.Config} {styles : List Definition.Style}
    {table : Audit.Accounts c styles} {current : Definition.Election} {ids : List Digest}
    {entry : LogEntry} {item : LockedLog.Earlier} {h : BallotHeader}
    {old : Audit.Account c styles} {style : Definition.Style} {final : Admission.State}
    (bound : BallotHeader.bind c.version c.history.code entry item.header = .ok h)
    (state : h.state.toNat = ids.length)
    (found : table[h.handle.val]? = some old)
    (named : old.registration.leaf.handle = h.handle)
    (listed : current.styles.find? (fun s : Definition.Style =>
      s.ballot.id == old.registration.leaf.styleId) = some style)
    (assigned : style.units.contains old.registration.leaf.unitId.val = true)
    {checked : SignedBallot.Checked (request old style ids h state).snapshot
      (DefinitionBallot.policy current) Audit.work ⟨item.credential, entry, item.header, item.parts⟩}
    (verified : SignedBallot.verifyBound (request old style ids h state).snapshot
      (DefinitionBallot.policy current) Audit.work ⟨item.credential, entry, item.header, item.parts⟩
      h bound = .ok checked)
    (origin : checked.originOK old.registration.leaf.credentialId = true)
    (admitted : Admission.step current.policy.replacement old.admission
      (.ballot h.revision) = .ok final) :
    ∃ next, ballot table current ids entry item h bound = .ok next := by
  unfold ballot
  rw [dite_eq_left state]
  split
  · rename_i miss
    exact nomatch found.symm.trans miss
  rename_i actual lookup
  have eq := Option.some.inj (lookup.symm.trans found)
  subst actual
  dsimp only
  rw [dite_eq_left named]
  split
  · rename_i miss
    exact nomatch listed.symm.trans miss
  rename_i actual lookup
  have eq := Option.some.inj (lookup.symm.trans listed)
  subst actual
  rw [dite_eq_left assigned]
  rw [verified]
  simp only [Bind.bind, Except.bind, require, origin, ↓reduceIte]
  split
  · rename_i err
    exact nomatch admitted.symm.trans err
  · exact ⟨_, rfl⟩

end SafeVote.Format2.AmendedAccount

namespace SafeVote.Format2.CompleteDraft
open Profile DraftBallot

variable {pin code handle : Digest} {x : AdmissionWire.Input}
  {v : AdmissionReport.Checked .test pin code x false} {credentialBody : Bytes}
  {a : AuthenticatedDraft.Authorized v handle credentialBody}
  {d : Reviewed a.snapshot Audit.work} {signature : Bytes} {h : BallotHeader}

/-- Rebuild the exact entry and public header body consumed by verification.
    The signature is excluded from the tracker and included in the body. -/
theorem row_bound {s : Snapshot} {d : Reviewed s Audit.work}
    (attached : withSignature d signature = .ok h) :
    BallotHeader.bind s.version s.election (row d h)
      (BallotHeader.codec.encode h) = .ok h := by
  obtain ⟨size, _, _, same⟩ := withSignature_ok attached
  refine BallotHeader.bind_canonical rfl rfl rfl size rfl ?_ rfl
  exact congrArg sha same.symm

private theorem verified_header {s : Snapshot} {policy : SignedBallot.Policy}
    {e : SignedBallot.Evidence} {cred : Credential}
    (bound : BallotHeader.bind s.version s.election e.entry e.headerBody = .ok h)
    (key : Credential.read policy.allowed policy.authorities s.binding.credentialId
      e.credentialBody = .ok cred)
    (valid : checkParts s Audit.work h e.parts = .ok ()) :
    (SignedBallot.verify s policy Audit.work e).map (fun c => c.header) =
    if SignedBallot.signatureOK s cred h then .ok h else .error "ballot.signature" := by
  have parts := valid
  unfold checkParts at parts
  iterate 2 obtain ⟨_, _, parts⟩ := Profile.Checked.bind_ok.mp parts
  obtain ⟨_, tag, parts⟩ := Profile.Checked.bind_ok.mp parts
  obtain ⟨_, state, parts⟩ := Profile.Checked.bind_ok.mp parts
  obtain ⟨_, credential, _⟩ := Profile.Checked.bind_ok.mp parts
  have same := beq_iff_eq.mp (Profile.Checked.require_ok.mp credential)
  rw [← SignedBallot.verifyBound_eq_verify bound]
  simp only [SignedBallot.verifyBound, tag, state, Bind.bind, Except.bind, dite_eq_left same]
  split
  · rename_i actual found
    have eq := Except.ok.inj (found.symm.trans key)
    subst actual
    split
    · split
      · rename_i fail
        exact nomatch valid.symm.trans fail
      · rfl
    · rfl
  · rename_i fail
    exact nomatch key.symm.trans fail

/-- The only remaining public check for these exact bytes is the signature
    under the authorized credential on the original signing input. -/
theorem signed_result (attached : withSignature d signature = .ok h)
    (valid : checkParts a.snapshot Audit.work h d.val.parts = .ok ()) :
    (SignedBallot.verify a.snapshot a.policy Audit.work
      ⟨credentialBody, row d h, BallotHeader.codec.encode h, d.val.parts⟩).map
      (fun c => c.header) =
    if Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
         (signingInput d) signature SignedBallot.context then .ok h
    else .error "ballot.signature" := by
  obtain ⟨_, sig, _, input⟩ := withSignature_ok attached
  refine Eq.trans (verified_header (cred := a.credential) (row_bound attached) a.read valid) ?_
  apply congrArg (fun b : Bool => if b then Except.ok h else Except.error "ballot.signature")
  exact congr (congrArg (fun msg bytes => Sig.verify (.composite SignedBallot.algorithm)
    a.credential.pub.val msg bytes SignedBallot.context) input) sig


private theorem has_result {α β : Type} {x : Check α} {f : α → β} {y : β}
    (ok : x.map f = .ok y) : ∃ z, x = .ok z := by
  cases x with
  | error => cases ok
  | ok z => exact ⟨z, rfl⟩

/-- For a draft actually authorized and prepared against this checked
    history, successful completion is equivalent to the platform signature
    passing verification on exactly the reviewed signing input. -/
theorem finish_iff {seed : Nonce.Seed} {marks : List (List Nat)}
    (authorized : AuthenticatedDraft.authorize v handle credentialBody = .ok a)
    (prepared : AuthenticatedDraft.prepare a seed marks = .ok d) :
    (∃ p, finish a d signature = .ok p) ↔
    Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
      (signingInput d) signature SignedBallot.context = true := by
  constructor
  · rintro ⟨p, _⟩
    exact signed a p
  intro valid
  have width := (Sig.size_of_composite (algorithm := SignedBallot.algorithm) valid).2
  obtain ⟨header, attached, _, _, parts⟩ :=
    prepared_attachment (budget := Audit.work) (by decide) prepared width
  have result := signed_result (a := a) attached parts
  rw [ite_eq_left valid] at result
  obtain ⟨checked, verified⟩ := has_result result
  have account := parts
  unfold checkParts at account
  iterate 2 obtain ⟨_, _, account⟩ := Profile.Checked.bind_ok.mp account
  obtain ⟨_, tag, account⟩ := Profile.Checked.bind_ok.mp account
  obtain ⟨_, atState, account⟩ := Profile.Checked.bind_ok.mp account
  obtain ⟨_, _, account⟩ := Profile.Checked.bind_ok.mp account
  obtain ⟨_, atRevision, _⟩ := Profile.Checked.bind_ok.mp account
  have named : header.handle = handle := beq_iff_eq.mp (Profile.Checked.require_ok.mp tag)
  have state : header.state.toNat = v.timeline.view.ids.length := by
    rw [beq_iff_eq.mp (Profile.Checked.require_ok.mp atState)]
    exact a.request.state_eq
  have rev : header.revision = a.revision := beq_iff_eq.mp (Profile.Checked.require_ok.mp atRevision)
  have found : v.final[header.handle.val]? = some a.old := by rw [named]; exact a.found
  have admitted : Admission.step (AuthenticatedDraft.current v).policy.replacement
      a.old.admission (.ballot header.revision) = .ok a.next := by rw [rev]; exact a.admitted
  have bound := row_bound attached
  unfold finish
  refine check_success attached bound ?_
  have full : ∃ z, SignedBallot.verify
      (AmendedAccount.request a.old a.style v.timeline.view.ids header state).snapshot
      a.policy Audit.work ⟨credentialBody, row d header, BallotHeader.codec.encode header, d.val.parts⟩ =
        .ok z := by
    rw [a.request_snapshot header state rev]
    exact ⟨checked, verified⟩
  obtain ⟨z, ok⟩ := full
  refine AmendedAccount.ballot_success bound state found (a.named.trans named.symm)
    (AuthenticatedDraft.authorize_style authorized) a.assigned (checked := z) ?_ ?_ admitted
  · exact (SignedBallot.verifyBound_eq_verify _).trans ok
  · exact z.originOK_of_hybrid _ a.read

end SafeVote.Format2.CompleteDraft
