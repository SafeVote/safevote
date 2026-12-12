import SafeVote.Format2.FinishComplete
import SafeVote.Format2.DraftCommitment

/-! # One-shot, process-local review of a synthetic ballot

Only the public draft and its public context survive preparation. The
application owns seed generation and disposal. Neither Lean nor this API
guarantees erasure of temporary storage. Do not serialize a session.

Lean's atomic reference swap arbitrates all aliases in this runtime. It
does not coordinate other processes, independently prepared drafts, or
network submissions. A successful finish returns a locally checked
candidate, never a reservation or receipt. -/
namespace SafeVote.Format2.DraftSession
open Profile

variable {pin code : Digest} {x : AdmissionWire.Input}

/-- Match the authenticated log prefix, not the note envelope. Renewed
    signatures on the same prefix do not invalidate review. These fields
    are compared exactly. Inferring equal underlying records from equal
    commitments still assumes collision resistance. -/
private structure Prefix where
  definition : Digest
  election : Digest
  origin : Bytes
  size : Nat
  root : Bytes
  deriving DecidableEq

private def identityOf (v : AdmissionReport.Checked .test pin code x false) : Prefix :=
  let c := v.timeline.checkpoint.checkpoint
  ⟨pin, code, c.origin, c.size, c.root⟩

private structure Pending where
  atReview : Prefix
  credential : Bytes
  draft : DraftBallot.Unsigned
  signingInput : Bytes

/-- All copies share the same one-way operation. No reference or reset
    operation is exposed. -/
structure Token where
  private mk ::
  private take : BaseIO (Option Pending)

structure Review where
  signingInput : Bytes
  tracker : Digest
  token : Token

structure Completed where
  entry : LogEntry
  header : BallotHeader
  body : LockedLog.Earlier

private def store (p : Pending) : BaseIO Token := do
  let cell ← IO.mkRef (some p)
  -- ST.Ref.swap is atomic. The first operation removes the draft before
  -- any comparison, decoding or signature check, including failing ones.
  return ⟨cell.swap none⟩

private def storeResult {v : AdmissionReport.Checked .test pin code x false}
    {handle : Digest} {credentialBody : Bytes}
    (a : AuthenticatedDraft.Authorized v handle credentialBody)
    (result : Check (DraftBallot.Reviewed a.snapshot Audit.work)) : BaseIO (Check Review) := do
  match result with
  | .error e => return .error e
  | .ok draft =>
    let input := DraftBallot.signingInput draft
    let token ← store ⟨identityOf v, credentialBody, draft.val, input⟩
    return .ok ⟨input, ContestProof.digest input, token⟩

/-- Keep only public values after the private preparer returns. -/
def beginAuthorized {v : AdmissionReport.Checked .test pin code x false}
    {handle : Digest} {credentialBody : Bytes}
    (a : AuthenticatedDraft.Authorized v handle credentialBody) (seed : Nonce.Seed)
    (marks : List (List Nat)) : BaseIO (Check Review) :=
  storeResult a (AuthenticatedDraft.prepare a seed marks)

/-- Low-level marks are in canonical encrypted-column order. The producer
    supplies a fresh private seed. No signing key crosses this boundary. -/
def beginReview (v : AdmissionReport.Checked .test pin code x false)
    (handle : Digest) (credentialBody : Bytes) (seed : Nonce.Seed)
    (marks : List (List Nat)) : BaseIO (Check Review) := do
  match AuthenticatedDraft.authorize v handle credentialBody with
  | .error e => return .error e
  | .ok a => beginAuthorized a seed marks

def cancel (token : Token) : BaseIO (Check Unit) := do
  match ← token.take with
  | none => return .error "session.consumed"
  | some _ => return .ok ()

/-- Consume the recomputed review before comparing it with the voter's
    first commitment. No signature or submission is produced on either outcome. -/
def challenge (token : Token) (statement tracker : Bytes) : BaseIO (Check Bool) := do
  match ← token.take with
  | none => return .error "session.consumed"
  | some p =>
    return .ok (DraftChallenge.agrees statement tracker p.signingInput (sha p.signingInput))

/-- Rebuild the proof against the current snapshot without carrying the
    original report in the session. Preserve the checker's refusal. -/
private def recover (s : DraftBallot.Snapshot) (d : DraftBallot.Unsigned) :
    Check (DraftBallot.Reviewed s Audit.work) :=
  match checked : DraftBallot.checkParts s Audit.work d.header d.parts with
  | .error e => .error e
  | .ok () => .ok ⟨d, checked⟩

private def complete (p : Pending) (v : AdmissionReport.Checked .test pin code x false)
    (signature : Bytes) : Check Completed := do
  if p.atReview ≠ identityOf v then throw "session.changed"
  -- Re-establish the proof against the supplied report. Keeping this
  -- report in the token would also keep the full public roll and log.
  let d := p.draft
  let a ← AuthenticatedDraft.authorize v d.header.handle p.credential
  let reviewed ← recover a.snapshot d
  require (DraftBallot.signingInput reviewed == p.signingInput) "session.changed"
  let candidate ← CompleteDraft.finish a reviewed signature
  return ⟨candidate.entry, candidate.header, candidate.body⟩

/-- Supply a freshly verified pre-close report. The caller is responsible
    for obtaining the latest prefix. A changed prefix or a bad signature
    consumes the token just like successful completion or cancellation. -/
def finish (token : Token) (v : AdmissionReport.Checked .test pin code x false)
    (signature : Bytes) : BaseIO (Check Completed) := do
  match ← token.take with
  | none => return .error "session.consumed"
  | some p => return complete p v signature

/-- Take the token before parsing replacement evidence. Even a failed
    refresh retires the draft, and a losing concurrent caller does no replay. -/
def finishFrom (token : Token) (definition election evidence signature : Bytes) :
    BaseIO (Check Completed) := do
  match ← token.take with
  | none => return .error "session.consumed"
  | some p => return do
    let expected ← DefinitionReport.digest definition
    let electionCode ← DefinitionReport.digest election
    let packet ← AdmissionWire.read evidence
    let verified ← AdmissionReport.verify .test expected electionCode packet
    complete p verified signature

/-! ## What follows from the result of the runtime swap -/

section
variable {pin' code' : Digest} {y : AdmissionWire.Input}
  {before : AdmissionReport.Checked .test pin code x false}
  {after : AdmissionReport.Checked .test pin' code' y false}
  {p : Pending} {signature : Bytes} {out : Completed}

/-- The five values fixed at review. The two reports may come from
    independently supplied packets, pins and checkpoint signatures. -/
def SameCheckpoint (left : AdmissionReport.Checked .test pin code x false)
    (right : AdmissionReport.Checked .test pin' code' y false) : Prop :=
  let a := left.timeline.checkpoint.checkpoint
  let b := right.timeline.checkpoint.checkpoint
  pin.val = pin'.val ∧ code.val = code'.val ∧ a.origin = b.origin ∧
    a.size = b.size ∧ a.root = b.root

private theorem identityOf_eq_iff :
    identityOf before = identityOf after ↔ SameCheckpoint before after := by
  simp only [identityOf, SameCheckpoint, Prefix.mk.injEq, Subtype.ext_iff]

/-- A difference in any field stops the actual completion function
    before authorization, proof replay or signature verification. -/
private theorem complete_changed (stored : p.atReview = identityOf before)
    (changed : ¬ SameCheckpoint before after) :
    complete p after signature = .error "session.changed" := by
  have mismatch : p.atReview ≠ identityOf after := by
    rw [stored]
    exact mt identityOf_eq_iff.mp changed
  unfold complete
  rw [ite_eq_left mismatch]
  rfl

private theorem complete_ok (stored : p.atReview = identityOf before)
    (ok : complete p after signature = .ok out) : SameCheckpoint before after := by
  apply Classical.byContradiction
  intro changed
  rw [complete_changed stored changed] at ok
  cases ok

end

/- BaseIO is a state transformer. These statements reason pointwise about
   the world passed to the actual operation and its returned world. They
   do not assign a semantics to the runtime's opaque atomic swap. -/
private theorem store_take (p : Pending) (w : Void IO.RealWorld) :
    ∃ cell : IO.Ref (Option Pending),
      (IO.mkRef (some p) : BaseIO _) w = ⟨cell, (store p w).state⟩ ∧
      (store p w).val.take = cell.swap none := by
  exact ⟨((IO.mkRef (some p) : BaseIO _) w).val, rfl, rfl⟩

private theorem run_bind {α β : Type} (x : BaseIO α) (f : α → BaseIO β) (w : Void IO.RealWorld) :
    (x >>= f) w = f (x w).val (x w).state := rfl

private theorem cancel_step (t : Token) (w : Void IO.RealWorld) :
    cancel t w = ⟨(match (t.take w).val with
      | none => .error "session.consumed"
      | some _ => .ok ()), (t.take w).state⟩ := by
  unfold cancel
  rw [run_bind]
  cases (t.take w).val <;> rfl

private theorem finish_step (t : Token) (w : Void IO.RealWorld)
    (v : AdmissionReport.Checked .test pin code x false) (signature : Bytes) :
    finish t v signature w = ⟨(match (t.take w).val with
      | none => .error "session.consumed"
      | some p => complete p v signature), (t.take w).state⟩ := by
  unfold finish
  rw [run_bind]
  cases (t.take w).val <;> rfl

private theorem finishFrom_step (t : Token) (w : Void IO.RealWorld)
    (definition election evidence signature : Bytes) :
    finishFrom t definition election evidence signature w = ⟨(match (t.take w).val with
      | none => .error "session.consumed"
      | some p => do
        let expected ← DefinitionReport.digest definition
        let electionCode ← DefinitionReport.digest election
        let packet ← AdmissionWire.read evidence
        let verified ← AdmissionReport.verify .test expected electionCode packet
        complete p verified signature), (t.take w).state⟩ := by
  unfold finishFrom
  rw [run_bind]
  cases (t.take w).val <;> rfl

/-- No evidence parsing, signature checking or later state transition
    occurs on any path after a take which returns none. -/
private theorem taken_none {t : Token} {w : Void IO.RealWorld} (empty : (t.take w).val = none) :
    cancel t w = ⟨.error "session.consumed", (t.take w).state⟩ ∧
    (∀ {pin code : Digest} {x : AdmissionWire.Input}
      (v : AdmissionReport.Checked .test pin code x false) (signature : Bytes),
      finish t v signature w = ⟨.error "session.consumed", (t.take w).state⟩) ∧
    (∀ definition election evidence signature,
      finishFrom t definition election evidence signature w =
        ⟨.error "session.consumed", (t.take w).state⟩) := by
  simp only [cancel_step, finish_step, finishFrom_step, empty, and_self, implies_true]

private theorem cancel_taken {t : Token} {w : Void IO.RealWorld} {p : Pending}
    (taken : (t.take w).val = some p) :
    cancel t w = ⟨.ok (), (t.take w).state⟩ := by
  rw [cancel_step, taken]

section
variable {t : Token} {w : Void IO.RealWorld} {p : Pending}
  {definition election evidence signature : Bytes}
  {v : AdmissionReport.Checked .test pin code x false}

/-- Decode the supplied evidence after taking the pending review. A
    checked packet reaches exactly the same decision as direct finish. -/
private theorem replay_checked (taken : (t.take w).val = some p)
    (pinned : DefinitionReport.digest definition = .ok pin)
    (coded : DefinitionReport.digest election = .ok code)
    (packet : AdmissionWire.read evidence = .ok x)
    (verified : AdmissionReport.verify .test pin code x = .ok v) :
    finishFrom t definition election evidence signature w =
      ⟨complete p v signature, (t.take w).state⟩ := by
  rw [finishFrom_step, taken]
  simp only [pinned, coded, packet, verified, Bind.bind, Except.bind]

end

/-- The runtime supplied the exact review to this call. This predicate
    observes a take in the model. It cannot read or reset the live token. -/
def TookReview {v : AdmissionReport.Checked .test pin code x false}
    {handle : Digest} {credentialBody : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credentialBody}
    (t : Token) (w : Void IO.RealWorld) (d : DraftBallot.Reviewed a.snapshot Audit.work) : Prop :=
  (t.take w).val = some ⟨identityOf v, credentialBody, d.val, DraftBallot.signingInput d⟩

section
variable {t : Token} {w : Void IO.RealWorld} {v : AdmissionReport.Checked .test pin code x false}
    {handle : Digest} {credentialBody : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credentialBody}
    {d : DraftBallot.Reviewed a.snapshot Audit.work}
    {definition election evidence signature : Bytes}

/-- The returned review exposes the expected signing input and tracker.
    Its token refers to a cell initialized with those bytes and the
    checked public draft. This specifies allocation, not runtime atomicity. -/
def StoredReview (a : AuthenticatedDraft.Authorized v handle credentialBody)
    (d : DraftBallot.Reviewed a.snapshot Audit.work) (w w' : Void IO.RealWorld)
    (r : Review) : Prop :=
  r.signingInput = DraftBallot.signingInput d ∧
  r.tracker = ContestProof.digest r.signingInput ∧
  ∃ cell : IO.Ref (Option Pending),
    (IO.mkRef (some (Pending.mk (identityOf v) credentialBody d.val
      (DraftBallot.signingInput d))) : BaseIO _) w = ⟨cell, w'⟩ ∧
    r.token.take = cell.swap none

theorem begin_stores {seed : Nonce.Seed} {marks : List (List Nat)}
    (prepared : AuthenticatedDraft.prepare a seed marks = .ok d) (w : Void IO.RealWorld) :
    ∃ r, (beginAuthorized a seed marks w).val = .ok r ∧
      StoredReview a d w (beginAuthorized a seed marks w).state r := by
  unfold beginAuthorized
  rewrite [prepared]
  let p : Pending := ⟨identityOf v, credentialBody, d.val, DraftBallot.signingInput d⟩
  exact ⟨⟨p.signingInput, ContestProof.digest p.signingInput, (store p w).val⟩,
    rfl, rfl, rfl, store_take p w⟩

/-- No allocation or change to the world on preparation failure. -/
theorem begin_refused {seed : Nonce.Seed} {marks : List (List Nat)} {e : String}
    (refused : AuthenticatedDraft.prepare a seed marks = .error e) (w : Void IO.RealWorld) :
    beginAuthorized a seed marks w = ⟨.error e, w⟩ := by
  unfold beginAuthorized
  rewrite [refused]
  rfl

-- Eliminate the recovered review here. Doing this inside finish_checked
-- also substitutes through the entire candidate indexed by that review.
private theorem recovered_draft {s : DraftBallot.Snapshot} {u : DraftBallot.Unsigned}
    {r : DraftBallot.Reviewed s Audit.work} (ok : recover s u = .ok r) : r.val = u := by
  unfold recover at ok
  split at ok <;> cases ok
  rfl

private theorem finish_taken {out : Completed} {q : Pending}
    (taken : (t.take w).val = some q)
    (ok : (finishFrom t definition election evidence signature w).val = .ok out) :
    ∃ (pin' code' : Digest) (y : AdmissionWire.Input)
      (after : AdmissionReport.Checked .test pin' code' y false)
      (b : AuthenticatedDraft.Authorized after q.draft.header.handle q.credential)
      (r : DraftBallot.Reviewed b.snapshot Audit.work)
      (p : CompleteDraft.Candidate after.final (AuthenticatedDraft.current after)
        after.timeline.view.ids r q.credential signature),
      DefinitionReport.digest definition = .ok pin' ∧ DefinitionReport.digest election = .ok code' ∧
      AdmissionWire.read evidence = .ok y ∧ AdmissionReport.verify .test pin' code' y = .ok after ∧
      AuthenticatedDraft.authorize after q.draft.header.handle q.credential = .ok b ∧
      q.atReview = identityOf after ∧ r.val = q.draft ∧ DraftBallot.signingInput r = q.signingInput ∧
      CompleteDraft.finish b r signature = .ok p ∧ out = ⟨p.entry, p.header, p.body⟩ := by
  rw [finishFrom_step, taken] at ok
  dsimp only at ok
  obtain ⟨pin', pinned, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨code', coded, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨y, parsed, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨after, verified, ok⟩ := Profile.Checked.bind_ok.mp ok
  unfold complete at ok
  dsimp only at ok
  split at ok
  · cases ok
  rename_i unchanged
  obtain ⟨b, authorized, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨r, recovered, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, checked, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨p, finished, ok⟩ := Profile.Checked.bind_ok.mp ok
  exact ⟨pin', code', y, after, b, r, p, pinned, coded, parsed, verified, authorized,
    Decidable.byContradiction unchanged, recovered_draft recovered,
    eq_of_beq (Profile.Checked.require_ok.mp checked), finished, (Profile.Checked.pure_ok.mp ok).symm⟩

/-- Even without the original preparation witnesses, a successful refresh
    supplies a reauthorized review with exactly the values taken from the token.
    This does not assert how the original draft was made or displayed. -/
theorem finish_rechecked {out : Completed}
    (ok : (finishFrom t definition election evidence signature w).val = .ok out) :
    ∃ (pin code handle : Digest) (y : AdmissionWire.Input)
      (after : AdmissionReport.Checked .test pin code y false) (credential : Bytes)
      (b : AuthenticatedDraft.Authorized after handle credential)
      (r : DraftBallot.Reviewed b.snapshot Audit.work)
      (p : CompleteDraft.Candidate after.final (AuthenticatedDraft.current after)
        after.timeline.view.ids r credential signature),
      DefinitionReport.digest definition = .ok pin ∧ DefinitionReport.digest election = .ok code ∧
      AdmissionWire.read evidence = .ok y ∧ AdmissionReport.verify .test pin code y = .ok after ∧
      AuthenticatedDraft.authorize after handle credential = .ok b ∧ TookReview (a := b) t w r ∧
      CompleteDraft.finish b r signature = .ok p ∧ out = ⟨p.entry, p.header, p.body⟩ := by
  cases taken : (t.take w).val with
  | none =>
    rw [finishFrom_step, taken] at ok
    cases ok
  | some q =>
    obtain ⟨pin, code, y, after, b, r, p, pinned, coded, parsed, verified, auth, same,
      recovered, input, done, result⟩ := finish_taken taken ok
    refine ⟨pin, code, _, y, after, q.credential, b, r, p, pinned, coded, parsed, verified, auth,
      ?_, done, result⟩
    unfold TookReview
    rw [taken, ← same, recovered, input]

private theorem finish_checked {out : Completed}
    (taken : TookReview (a := a) t w d)
    (ok : (finishFrom t definition election evidence signature w).val = .ok out) :
    ∃ (pin' code' : Digest) (y : AdmissionWire.Input)
      (after : AdmissionReport.Checked .test pin' code' y false)
      (b : AuthenticatedDraft.Authorized after d.val.header.handle credentialBody)
      (r : DraftBallot.Reviewed b.snapshot Audit.work)
      (p : CompleteDraft.Candidate after.final (AuthenticatedDraft.current after)
        after.timeline.view.ids r credentialBody signature),
      r.val = d.val ∧ DraftBallot.signingInput r = DraftBallot.signingInput d ∧
        b.snapshot.election = code ∧ CompleteDraft.finish b r signature = .ok p ∧
        out = ⟨p.entry, p.header, p.body⟩ := by
  unfold TookReview at taken
  obtain ⟨pin', code', y, after, b, r, p, _, _, _, _, _, unchanged, recovered, input,
    finished, result⟩ := finish_taken taken ok
  have same := identityOf_eq_iff.mp unchanged
  exact ⟨pin', code', y, after, b, r, p, recovered, input,
    b.bound.1.trans (Subtype.ext same.2.1.symm), finished, result⟩

/-- A successful refresh of a taken review returned a candidate for the
    same unsigned draft and credential. The new report may use a different
    witness envelope. No equality of reports is assumed. -/
theorem finish_candidate {out : Completed}
    (taken : TookReview (a := a) t w d)
    (ok : (finishFrom t definition election evidence signature w).val = .ok out) :
    ∃ (pin' code' : Digest) (y : AdmissionWire.Input)
      (after : AdmissionReport.Checked .test pin' code' y false)
      (b : AuthenticatedDraft.Authorized after d.val.header.handle credentialBody)
      (r : DraftBallot.Reviewed b.snapshot Audit.work)
      (p : CompleteDraft.Candidate after.final (AuthenticatedDraft.current after)
        after.timeline.view.ids r credentialBody signature),
      r.val = d.val ∧ CompleteDraft.finish b r signature = .ok p ∧
        out = ⟨p.entry, p.header, p.body⟩ := by
  obtain ⟨pin', code', y, after, b, r, p, same, _, _, finished, result⟩ :=
    finish_checked taken ok
  exact ⟨pin', code', y, after, b, r, p, same, finished, result⟩

theorem replay_changed {pin' code' : Digest} {y : AdmissionWire.Input}
    {after : AdmissionReport.Checked .test pin' code' y false}
    (taken : TookReview (a := a) t w d)
    (pinned : DefinitionReport.digest definition = .ok pin')
    (coded : DefinitionReport.digest election = .ok code')
    (packet : AdmissionWire.read evidence = .ok y)
    (verified : AdmissionReport.verify .test pin' code' y = .ok after)
    (changed : ¬ SameCheckpoint v after) :
    (finishFrom t definition election evidence signature w).val = .error "session.changed" := by
  rw [replay_checked taken pinned coded packet verified]
  exact complete_changed (p := ⟨identityOf v, credentialBody, d.val, DraftBallot.signingInput d⟩)
    (signature := signature) rfl changed

end

private theorem ok_bind {α β : Type} (a : α) (f : α → Check β) :
    ((Except.ok a : Check α) >>= f) = f a := rfl

private theorem map_ok {α : Type} (r : Check α) (f : α → Completed) (call : Check Completed)
    (h : (r >>= fun p => pure (f p)) = call) :
    (∃ c, call = .ok c) ↔ ∃ p, r = .ok p := by
  subst call
  cases r <;> simp [Bind.bind, Except.bind, pure, Except.pure]

private theorem recover_ok {s : DraftBallot.Snapshot}
    (d : DraftBallot.Reviewed s Audit.work) : recover s d.val = .ok d := by
  unfold recover
  split
  · rename_i bad
    exact nomatch d.property.symm.trans bad
  · rfl

/-- For the pending values stored by beginAuthorized, rechecking the same
    verified history leaves exactly the signature check. This describes the
    pure step after a successful take, not the runtime's atomic operation. -/
private theorem complete_iff {v : AdmissionReport.Checked .test pin code x false}
    {handle : Digest} {credentialBody signature : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credentialBody}
    {d : DraftBallot.Reviewed a.snapshot Audit.work}
    {seed : Nonce.Seed} {marks : List (List Nat)}
    (authorized : AuthenticatedDraft.authorize v handle credentialBody = .ok a)
    (prepared : AuthenticatedDraft.prepare a seed marks = .ok d) :
    (∃ c, complete ⟨identityOf v, credentialBody, d.val, DraftBallot.signingInput d⟩
      v signature = .ok c) ↔
    Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
      (DraftBallot.signingInput d) signature SignedBallot.context = true := by
  have result := CompleteDraft.finish_iff (a := a) (d := d) (signature := signature)
    authorized prepared

  suffices ∀ call, complete ⟨identityOf v, credentialBody, d.val, DraftBallot.signingInput d⟩
      v signature = call → ((∃ c, call = .ok c) ↔ ∃ p, CompleteDraft.finish a d signature = .ok p) from
    (this _ rfl).trans result
  intro call hc
  unfold complete at hc
  dsimp only at hc
  rewrite [ite_eq_right (fun h => h rfl)] at hc
  rewrite [(a.positions d).1, authorized, ok_bind] at hc
  rewrite [recover_ok d, ok_bind] at hc
  rewrite [beq_self_eq_true] at hc
  exact map_ok (CompleteDraft.finish a d signature) (fun p => ⟨p.entry, p.header, p.body⟩) call hc

/-- The byte-oriented API has exactly the signature acceptance condition
    when the taken review was authorized and prepared on the checked input. -/
theorem replay_iff {t : Token} {w : Void IO.RealWorld}
    {v : AdmissionReport.Checked .test pin code x false}
    {handle : Digest} {credentialBody definition election evidence signature : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credentialBody}
    {d : DraftBallot.Reviewed a.snapshot Audit.work}
    {seed : Nonce.Seed} {marks : List (List Nat)}
    (authorized : AuthenticatedDraft.authorize v handle credentialBody = .ok a)
    (prepared : AuthenticatedDraft.prepare a seed marks = .ok d)
    (taken : TookReview (a := a) t w d)
    (pinned : DefinitionReport.digest definition = .ok pin)
    (coded : DefinitionReport.digest election = .ok code)
    (packet : AdmissionWire.read evidence = .ok x)
    (verified : AdmissionReport.verify .test pin code x = .ok v) :
    (∃ c, (finishFrom t definition election evidence signature w).val = .ok c) ↔
    Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
      (DraftBallot.signingInput d) signature SignedBallot.context = true := by
  rw [replay_checked taken pinned coded packet verified]
  exact complete_iff (a := a) (d := d) (signature := signature) authorized prepared

end SafeVote.Format2.DraftSession

namespace SafeVote.Format2.DraftSession
open Profile

private theorem prepare_same {s s' : DraftBallot.Snapshot} {seed : Nonce.Seed}
    {marks : List (List Nat)} {d : DraftBallot.Reviewed s Audit.work}
    (same : s = s') (prepared : DraftBallot.prepare s Audit.work seed marks = .ok d) :
    ∃ d', DraftBallot.prepare s' Audit.work seed marks = .ok d' ∧
      d.val = d'.val ∧ DraftBallot.signingInput d = DraftBallot.signingInput d' := by
  subst s'
  exact ⟨d, prepared, rfl, rfl⟩

variable {pin code pin' code' handle : Digest} {x y : AdmissionWire.Input}
    {before : AdmissionReport.Checked .test pin code x false}
    {after : AdmissionReport.Checked .test pin' code' y false}
    {credential : Bytes}
    {a : AuthenticatedDraft.Authorized before handle credential}
    {b : AuthenticatedDraft.Authorized after handle credential}

/-- The same credential body produced both authorizations. The public
    key agrees without any assumption about collisions or policy equality. -/
private theorem credential_same {other : Digest}
    (a : AuthenticatedDraft.Authorized before handle credential)
    (b : AuthenticatedDraft.Authorized after other credential) : a.credential = b.credential := by
  have id : a.old.current.id = b.old.current.id :=
    Subtype.ext ((Credential.read_ok a.read).1.symm.trans (Credential.read_ok b.read).1)
  have read := a.read
  rewrite [id] at read
  exact (Credential.read_unique read b.read).resolve_right fun h => h.1 rfl

/-- The actual refresh check preserves the original signing bytes, tracker
    and public credential even when the refreshed report differs. -/
theorem finish_bound {t : Token} {w : Void IO.RealWorld}
    {definition election evidence signature : Bytes}
    {d : DraftBallot.Reviewed a.snapshot Audit.work} {out : Completed}
    (taken : TookReview (a := a) t w d)
    (ok : (finishFrom t definition election evidence signature w).val = .ok out) :
    out.entry.id = DraftBallot.tracker d ∧
    BallotHeader.signingInput 1 code out.header = DraftBallot.signingInput d ∧
    out.body.header = BallotHeader.codec.encode out.header ∧
    out.body.parts = d.val.parts ∧ out.body.credential = credential ∧
    out.header.signature.val = signature ∧
    Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
      (DraftBallot.signingInput d) signature SignedBallot.context = true := by
  obtain ⟨_, _, _, _, b, r, p, same, input, pinned, _, rfl⟩ := finish_checked taken ok
  obtain ⟨parts, cred, tracker, sig, statement⟩ := p.bound
  have checked := CompleteDraft.signed b p
  rw [input, ← credential_same a b] at checked
  refine ⟨tracker.trans (congrArg ContestProof.digest input), ?_, rfl,
    parts.trans (congrArg DraftBallot.Unsigned.parts same), cred, sig, checked⟩
  rw [pinned] at statement
  exact statement.trans input

/-- A second verified packet may carry a different witness envelope.
    Reauthorization for the same handle and credential and an unchanged
    derived snapshot suffice to reuse the initial preparation proof. The
    checkpoint identity is still required by the actual token check. -/
theorem replay_reauthorized_iff {t : Token} {w : Void IO.RealWorld}
    {definition election evidence signature : Bytes}
    {d : DraftBallot.Reviewed a.snapshot Audit.work}
    {seed : Nonce.Seed} {marks : List (List Nat)}
    (prepared : AuthenticatedDraft.prepare a seed marks = .ok d)
    (taken : TookReview (a := a) t w d)
    (pinned : DefinitionReport.digest definition = .ok pin')
    (coded : DefinitionReport.digest election = .ok code')
    (packet : AdmissionWire.read evidence = .ok y)
    (verified : AdmissionReport.verify .test pin' code' y = .ok after)
    (authorized : AuthenticatedDraft.authorize after handle credential = .ok b)
    (snapshot : a.snapshot = b.snapshot) :
    (∃ c, (finishFrom t definition election evidence signature w).val = .ok c) ↔
    SameCheckpoint before after ∧
      Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
        (DraftBallot.signingInput d) signature SignedBallot.context = true := by
  by_cases same : SameCheckpoint before after
  · obtain ⟨d', made, body, input⟩ := prepare_same snapshot prepared
    have taken' : TookReview (a := b) t w d' := by
      unfold TookReview at taken ⊢
      rewrite [identityOf_eq_iff.mpr same, body, input] at taken
      exact taken
    rewrite [and_iff_right same, credential_same a b, input]
    exact replay_iff (a := b) (d := d') authorized made taken' pinned coded packet verified
  · refine iff_of_false ?_ (fun h => same h.1)
    rintro ⟨c, done⟩
    rewrite [replay_checked taken pinned coded packet verified] at done
    exact same (complete_ok (before := before) (after := after) rfl done)

end SafeVote.Format2.DraftSession
