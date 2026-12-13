import SafeVote.Format2.AdmissionReport

/-! # Preparing a synthetic ballot against a witnessed pre-close prefix

First authenticate the public account, active style, credential and next
revision. Only then provide a fresh private seed and marks in canonical
column order. Authorization is relative to this prefix. It establishes
neither signing-key possession nor that intake will still accept the draft. -/

namespace SafeVote.Format2.AuthenticatedDraft
open Profile

variable {pin code : Digest} {x : AdmissionWire.Input}

/-- Preserve the exact configuration and roster indices of the replayed table. -/
abbrev AccountAt {c styles} (_ : Audit.Accounts c styles) := Audit.Account c styles

def current (v : AdmissionReport.Checked .test pin code x false) : Definition.Election :=
  v.timeline.view.current.checked.election

inductive Signer where
  | hybrid (key : Credential)
  | platform (key : Bytes)

def Signer.Authorized (policy : SignedBallot.Policy) (definition : Cbor.Value)
    (initial active : Digest) (body : Bytes) : Signer → Prop
  | .hybrid key => Credential.read policy.allowed policy.authorities active body = .ok key
  | .platform key =>
    Credential.read policy.allowed policy.authorities active body = .error "class.unsupported" ∧
    "webauthn-es256" ∈ policy.allowed.map Subtype.val ∧
    WebAuthnPolicy.references definition = [WebAuthnPolicy.marker WebAuthnPolicy.testPin] ∧
    active ≠ initial ∧ WebAuthnPreview.readKey WebAuthnPolicy.testRp active body = .ok key

/-- The replayed account supplies both IDs. Only a replacement can use the signed test RP. -/
def readSigner (policy : SignedBallot.Policy) (definition : Cbor.Value)
    (initial active : Digest) (body : Bytes) : Check Signer := do
  match Credential.read policy.allowed policy.authorities active body with
  | .ok key => return .hybrid key
  | .error reason =>
    if reason ≠ "class.unsupported" then throw reason
    require ("webauthn-es256" ∈ policy.allowed.map Subtype.val) "credential.type"
    require (WebAuthnPolicy.references definition == [WebAuthnPolicy.marker WebAuthnPolicy.testPin])
      "credential.webauthn"
    require (active != initial) "ballot.credential"
    return .platform (← WebAuthnPreview.readKey WebAuthnPolicy.testRp active body)

theorem readSigner_ok {policy definition initial active body signer}
    (ok : readSigner policy definition initial active body = .ok signer) :
    signer.Authorized policy definition initial active body := by
  unfold readSigner at ok
  split at ok
  · cases Checked.pure_ok.mp ok
    assumption
  · rename_i reason read
    split at ok
    · cases ok
    · rename_i platform
      obtain ⟨_, allowed, ok⟩ := Checked.bind_ok.mp ok
      obtain ⟨_, marker, ok⟩ := Checked.bind_ok.mp ok
      obtain ⟨_, changed, ok⟩ := Checked.bind_ok.mp ok
      obtain ⟨key, checked, ok⟩ := Checked.bind_ok.mp ok
      cases Checked.pure_ok.mp ok
      have same : reason = "class.unsupported" := by simpa using platform
      exact ⟨same ▸ read, of_decide_eq_true (Checked.require_ok.mp allowed),
        eq_of_beq (Checked.require_ok.mp marker), bne_iff_ne.mp (Checked.require_ok.mp changed), checked⟩

structure Authorized (v : AdmissionReport.Checked .test pin code x false)
    (handle : Digest) (credentialBody : Bytes) where
  old : AccountAt v.final
  found : v.final[handle.val]? = some old
  named : old.registration.leaf.handle = handle
  style : Definition.Style
  listed : style ∈ (current v).styles
  styled : style.ballot.id = old.registration.leaf.styleId
  assigned : style.units.contains old.registration.leaf.unitId.val = true
  credential : Signer
  read : readSigner (DefinitionBallot.policy (current v)) v.timeline.view.current.checked.value
    old.registration.leaf.credentialId old.current.id credentialBody = .ok credential
  fits : v.timeline.view.ids.length < 2^64
  revision : UInt64
  consecutive : revision.toNat = old.admission.ballots + 1
  next : Admission.State
  admitted : Admission.step (current v).policy.replacement old.admission (.ballot revision) = .ok next

def authorize (v : AdmissionReport.Checked .test pin code x false)
    (handle : Digest) (credentialBody : Bytes) : Check (Authorized v handle credentialBody) := do
  match found : v.final[handle.val]? with
  | none => throw "ballot.handle"
  | some old =>
    let leaf := old.registration.leaf
    if named : leaf.handle = handle then
      match listed : (current v).styles.find? (fun s => s.ballot.id == leaf.styleId) with
      | none => throw "ballot.style"
      | some style =>
        if assigned : style.units.contains leaf.unitId.val = true then
          have styled := eq_of_beq (List.find?_some
            (p := fun s : Definition.Style => s.ballot.id == leaf.styleId) listed)
          match read : readSigner (DefinitionBallot.policy (current v)) v.timeline.view.current.checked.value
              leaf.credentialId old.current.id credentialBody with
          | .error e => throw e
          | .ok credential =>
            if fits : v.timeline.view.ids.length < 2^64 then
              if bounded : old.admission.ballots + 1 < 2^64 then
                let rev := (old.admission.ballots + 1).toUInt64
                have consecutive : rev.toNat = old.admission.ballots + 1 := by
                  unfold rev; rw [UInt64.toNat_ofNat', Nat.mod_eq_of_lt bounded]
                match admitted : Admission.step (current v).policy.replacement old.admission
                    (.ballot rev) with
                | .error e => throw e
                | .ok next =>
                  return ⟨old, found, named, style, List.mem_of_find?_eq_some listed, styled,
                    assigned, credential, read, fits, rev, consecutive, next, admitted⟩
              else throw "ballot.revision"
            else throw "ballot.state"
        else throw "ballot.style"
    else throw "ballot.handle"

variable {v : AdmissionReport.Checked .test pin code x false}
  {handle : Digest} {credentialBody : Bytes}

def Authorized.policy (_ : Authorized v handle credentialBody) : SignedBallot.Policy :=
  DefinitionBallot.policy (current v)

def Authorized.request (a : Authorized v handle credentialBody) : BallotContext.Request :=
  let history : BallotContext.History := ⟨v.timeline.start.pin, ContestProof.digest x.rules.head,
    v.timeline.ceremony.digest, v.timeline.ceremony.keys, v.timeline.view.ids, a.fits⟩
  ⟨history, 1, a.style.ballot, handle, a.old.current.id, a.revision⟩

def Authorized.snapshot (a : Authorized v handle credentialBody) : DraftBallot.Snapshot :=
  a.request.snapshot

def prepare (a : Authorized v handle credentialBody) (seed : Nonce.Seed)
    (marks : List (List Nat)) : Check (DraftBallot.Reviewed a.snapshot Audit.work) :=
  DraftBallot.prepare a.snapshot Audit.work seed marks

/-- The account still has its original registration in the checked public
    roll, even if the voter now uses a different credential. -/
theorem Authorized.registered (a : Authorized v handle credentialBody) :
    a.old.registration ∈ v.index.roster ∧ a.old.registration.pair ∈ x.roll := by
  have kept := v.trace.registration_eq handle.val
  rw [a.found, Option.map_some] at kept
  obtain ⟨initial, found, same⟩ := Option.map_eq_some_iff.mp kept.symm
  obtain ⟨r, listed, _, rfl⟩ := (v.index.lookup _ _).mp found
  change r = a.old.registration at same
  rw [← same]
  exact ⟨listed, v.index.ordered ▸ List.mem_map_of_mem listed⟩

theorem Authorized.authority (a : Authorized v handle credentialBody) :
    a.credential.Authorized a.policy v.timeline.view.current.checked.value
      a.old.registration.leaf.credentialId a.old.current.id credentialBody := readSigner_ok a.read

def Authorized.signatureOK (a : Authorized v handle credentialBody)
    (message : Bytes) (tracker : Digest) (signature : Bytes) : Prop :=
  match a.credential with
  | .hybrid key => Sig.verify (.composite SignedBallot.algorithm) key.pub.val message signature
      SignedBallot.context = true
  | .platform _ => WebAuthnPreview.verify WebAuthnPolicy.testRp a.old.current.id tracker
      credentialBody signature = .ok ()

theorem Authorized.credential_digest (a : Authorized v handle credentialBody) :
    sha credentialBody = a.old.current.id.val := by
  have ok := a.authority
  cases family : a.credential with
  | hybrid key => rw [family] at ok; exact (Credential.read_ok ok).1
  | platform key => rw [family] at ok; exact WebAuthnPreview.readKey_digest ok.2.2.2.2

private def Signer.value : Signer → Cbor.Value
  | .hybrid key => Credential.codec.enc key
  | .platform key => .array [.text "webauthn-es256", .bytes key,
      .array [.bytes (sha WebAuthnPolicy.testRp.toUTF8)]]

private theorem Signer.canonical {policy definition initial active body signer}
    (ok : Signer.Authorized policy definition initial active body signer) :
    body = Cbor.encode signer.value ∧ body.size ≤ headerLimit := by
  cases signer with
  | hybrid key =>
    refine ⟨(Credential.read_ok ok).2.1, ?_⟩
    change Credential.read _ _ _ _ = .ok key at ok
    unfold Credential.read at ok
    split at ok
    · cases ok
    · omega
  | platform key =>
    have read := ok.2.2.2.2
    refine ⟨(WebAuthnPreview.readKey_canonical read).1, ?_⟩
    unfold WebAuthnPreview.readKey at read
    obtain ⟨_, size, _⟩ := Checked.bind_ok.mp read
    exact Nat.le_trans (of_decide_eq_true (Checked.require_ok.mp size)) (by decide : 256 ≤ headerLimit)

/-- The canonical credential body fixes both its family and its public key
    across authenticated elections or accounts, including after a refresh. -/
theorem Authorized.credential_same {pin' code' other : Digest} {y : AdmissionWire.Input}
    {w : AdmissionReport.Checked .test pin' code' y false}
    (a : Authorized v handle credentialBody) (b : Authorized w other credentialBody) :
    a.credential = b.credential := by
  obtain ⟨left, size⟩ := Signer.canonical a.authority
  obtain ⟨right, _⟩ := Signer.canonical b.authority
  have bound : (Cbor.encode a.credential.value).size < 2^64 := by
    rw [← left]; exact Nat.lt_of_le_of_lt size (by decide)
  have same := Cbor.encode_injective bound (left.symm.trans right)
  cases ha : a.credential <;> cases hb : b.credential <;> rw [ha,hb] at same
  · exact congrArg Signer.hybrid (Credential.codec.enc_injective same)
  · simp [Signer.value,Credential.fields] at same
  · simp [Signer.value,Credential.fields] at same
  · simpa [Signer.value] using same

/-- Both the amendment index and its digest use the ordered IDs from the
    witnessed rows. The revision counts even ballots voided by reissue. -/
theorem Authorized.bound (a : Authorized v handle credentialBody) :
    a.snapshot.election = code ∧ a.snapshot.key = v.timeline.ceremony.keys.joint ∧
    a.snapshot.state.toNat = v.timeline.view.ids.length ∧
    a.snapshot.binding.amendment = ElectionContext.state code
      (DefinitionTimeline.amendmentIds x.rules.entries) ∧
    a.snapshot.binding.handle = handle ∧ a.snapshot.binding.credentialId = a.old.current.id ∧
    a.snapshot.binding.styleId = a.old.registration.leaf.styleId ∧
    a.snapshot.binding.revision.toNat = a.old.admission.ballots + 1 ∧
    Admission.step (current v).policy.replacement a.old.admission
      (.ballot a.snapshot.binding.revision) = .ok a.next := by
  have pinned : a.request.history.code = code := (DefinitionTimeline.verifyRows_pins v.replayed).code
  have ids : v.timeline.view.ids = DefinitionTimeline.amendmentIds x.rules.entries :=
    v.trace.consumed.2.2.2.2
  exact ⟨pinned, rfl, a.request.state_eq, congr (congrArg ElectionContext.state pinned) ids,
    rfl, rfl, a.styled, a.consecutive, a.admitted⟩

/-- The public self-check of any returned draft pins its actual unsigned
    header to the same registered account and allowed admission step. -/
theorem Authorized.positions (a : Authorized v handle credentialBody)
    (d : DraftBallot.Reviewed a.snapshot Audit.work) :
    d.val.header.handle = handle ∧ d.val.header.credentialId = a.old.current.id ∧
    d.val.header.styleId = a.old.registration.leaf.styleId ∧
    d.val.header.state.toNat = v.timeline.view.ids.length ∧
    d.val.header.revision.toNat = a.old.admission.ballots + 1 ∧
    Admission.step (current v).policy.replacement a.old.admission
      (.ballot d.val.header.revision) = .ok a.next := by
  have ok := d.property
  unfold DraftBallot.checkParts at ok
  iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, tag, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, state, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, credential, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, revision, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨u, style, _⟩ := Profile.Checked.bind_ok.mp ok
  cases u
  rw [beq_iff_eq.mp (Profile.Checked.require_ok.mp state), beq_iff_eq.mp (Profile.Checked.require_ok.mp revision)]
  exact ⟨beq_iff_eq.mp (Profile.Checked.require_ok.mp tag), beq_iff_eq.mp (Profile.Checked.require_ok.mp credential),
    (BallotPart.checkStyle_ok style).1.trans a.styled, a.request.state_eq, a.consecutive, a.admitted⟩

/-- Equal proof input at the same amendment index of two authenticated
    histories binds the keys of their replayed ceremonies, up to a collision
    in the named context inputs. The signed roots need not agree. -/
theorem Authorized.proof_input_fixes_ceremony_key
    {pin' code' : Digest} {y : AdmissionWire.Input}
    {w : AdmissionReport.Checked .test pin' code' y false} {other : Digest} {body : Bytes}
    (a : Authorized v handle credentialBody) (b : Authorized w other body)
    {ix iy : Cbor.Token} {px py : ContestProof.Purpose} {c d : Cipher}
    {n m : UInt64} {r t : List Bytes}
    (index : (DefinitionTimeline.amendmentIds x.rules.entries).length =
      (DefinitionTimeline.amendmentIds y.rules.entries).length)
    (bound : (Cbor.encode a.request.binding.fields).size < 2^64)
    (hc : c.a < p ∧ c.b < p) (hd : d.a < p ∧ d.b < p)
    (size : (Cbor.encode ((a.request.scope ix px).fields c n r)).size < 2^64)
    (same : (a.request.scope ix px).input c n r = (b.request.scope iy py).input d m t) :
    DefinitionTimeline.Pins pin code x.rules x.rows v.timeline ∧
    DefinitionTimeline.Pins pin' code' y.rules y.rows w.timeline ∧
    Ceremony.replay v.timeline.start.checked ⟨256,256⟩ x.rows x.rules.ceremony = .ok v.timeline.ceremony ∧
    Ceremony.replay w.timeline.start.checked ⟨256,256⟩ y.rows y.rules.ceremony = .ok w.timeline.ceremony ∧
    (v.timeline.ceremony.keys.joint = w.timeline.ceremony.keys.joint ∨
      Log.CollideIn a.request.inputs b.request.inputs) := by
  refine ⟨DefinitionTimeline.verifyRows_pins v.replayed, DefinitionTimeline.verifyRows_pins w.replayed,
    (DefinitionTimeline.replay_facts v.replayed).2.2.1, (DefinitionTimeline.replay_facts w.replayed).2.2.1,
    BallotContext.proof_input_fixes_key (x := a.request) (y := b.request) ?_ bound hc hd size same⟩
  apply UInt64.toNat_inj.mp
  rw [a.request.state_eq, b.request.state_eq]
  change v.timeline.view.ids.length = w.timeline.view.ids.length
  rwa [v.trace.consumed.2.2.2.2, w.trace.consumed.2.2.2.2]

end SafeVote.Format2.AuthenticatedDraft
