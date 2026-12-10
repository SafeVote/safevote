import SafeVote.Format2.DraftSession
import SafeVote.Format2.AdmissionReport
import SafeVote.Log.Quorum

/-! # Rechecking a public admission history with a renewed witness note

Both reports must independently pass verification under the same pins.
The input records and all attachments except the note are identical.
The proof does not infer equal records from equal hashes, or establish
freshness, independent sources or an unchanged set of cosigners. -/

namespace SafeVote.Format2.DefinitionTimeline
open Profile

variable {mode : Definition.Mode} {pin code : Digest} {x : DefinitionWire.Input}
    {rows : List RollPrefix.Row} {closed : Bool} {r s : Result mode}

structure Stable (r s : Result mode) : Prop where
  start : r.start = s.start
  oldest : r.oldest = s.oldest
  view : r.view = s.view
  ceremony : r.ceremony = s.ceremony
  projected : r.projected = s.projected
  origin : r.checkpoint.checkpoint.origin = s.checkpoint.checkpoint.origin
  size : r.checkpoint.checkpoint.size = s.checkpoint.checkpoint.size
  root : r.checkpoint.checkpoint.root = s.checkpoint.checkpoint.root

private theorem replay_facts (ok : verifyRows mode pin code x rows closed = .ok r) :
    (∃ start, epoch mode pin x.locked = .ok start ∧ start.val = r.start) ∧
    (∃ drafts, DefinitionHistory.verify r.start.checked x.prior = .ok drafts ∧
      drafts.oldest = r.oldest) ∧
    Ceremony.replay r.start.checked ⟨256,256⟩ rows x.ceremony = .ok r.ceremony ∧
    scan r.start code (r.ceremony.entries.length + 1)
      (x.entries.drop r.ceremony.entries.length).tail x.changes true closed = .ok r.view := by
  unfold verifyRows at ok
  iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, eq, ok⟩ := Profile.Checked.bind_ok.mp ok
  rw [← Profile.Checked.pure_ok.mp eq] at ok
  obtain ⟨⟨start, raw, pinned⟩, first, ok⟩ := Profile.Checked.bind_ok.mp ok
  dsimp only at ok
  obtain ⟨_, drafts, ok⟩ := Profile.Checked.bind_ok.mp ok
  iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, ceremony, ok⟩ := Profile.Checked.bind_ok.mp ok
  iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  next bytes rest position =>
    iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, scanned, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    rw [← Profile.Checked.pure_ok.mp ok]
    refine ⟨⟨_, first, rfl⟩, ⟨_, drafts, rfl⟩, ceremony, ?_⟩
    dsimp only
    rw [position]
    exact scanned
  next => cases ok

/-- Replacing only the signed note preserves the election and replay
    outputs. Cosigners and optional checkpoint extensions may change. -/
theorem verifyRows_renewed {note : Bytes}
    (ok : verifyRows mode pin code x rows closed = .ok r)
    (next : verifyRows mode pin code {x with note := note} rows closed = .ok s) :
    Stable r s := by
  have p := verifyRows_pins ok
  have q := verifyRows_pins next
  obtain ⟨⟨_, first, ha⟩, drafts0, ceremony, view⟩ := replay_facts ok
  obtain ⟨⟨_, later, hb⟩, ⟨_, drafts', oldest'⟩, ceremony', view'⟩ := replay_facts next
  have start := ha.symm.trans ((congrArg Subtype.val (Except.ok.inj (first.symm.trans later))).trans hb)
  rw [start] at drafts0 ceremony view
  obtain ⟨_, drafts, oldest⟩ := drafts0
  have same := Except.ok.inj (ceremony.symm.trans ceremony')
  rw [same] at view
  obtain ⟨_, _, _, origin, _⟩ := Log.verifyCheckpoint_ok (Log.verify_of_trust p.signed).2
  obtain ⟨_, _, _, origin', _⟩ := Log.verifyCheckpoint_ok (Log.verify_of_trust q.signed).2
  rw [start] at origin
  exact ⟨start, oldest.symm.trans ((congrArg DefinitionHistory.Checked.oldest (Except.ok.inj
    (drafts.symm.trans drafts'))).trans oldest'), Except.ok.inj (view.symm.trans view'), same,
    Except.ok.inj (p.projected.symm.trans q.projected), origin.trans origin'.symm,
    p.length.symm.trans q.length, p.root.symm.trans q.root⟩

end SafeVote.Format2.DefinitionTimeline

namespace SafeVote.Format2.AmendedScan
open Profile DefinitionTimeline

variable {mode : Definition.Mode} {c : LockedLog.Config} {styles : List Definition.Style}
  {r s : Result mode} {table final : Audit.Accounts c styles} {pos : Nat} {ids : List Digest}
  {rows : List Bytes} {items : List LockedLog.Earlier} {changes : List Roll.Change}
  {reports : List Receipt}

private theorem single {ctx handle old change next}
    (h : Roll.Chain ctx handle old [change] next) : next = old.advance change := by
  cases h with
  | step _ tail => cases tail; rfl

private noncomputable def updateAt (tag : Bytes) (handle : Digest) (a : Option (Audit.Account c styles))
    (advance : Roll.Current → Roll.Current) (policy : Admission.Policy)
    (event : Admission.Event) : Option (Audit.Account c styles) :=
  if tag = handle.val then do
    let old ← a
    let state ← (Admission.step policy old.admission event).toOption
    return ⟨old.registration, advance old.current, state⟩
  else a

/-- Proof-only projection of one lookup from an already accepted trace.
    Its value on malformed inputs is immaterial. Each actual update
    supplies the admission and credential transition used below. -/
private noncomputable def accountAtEnd (epochs : List (Epoch mode)) (tag : Bytes)
    (a : Option (Audit.Account c styles)) (n : Nat) (rows : List Bytes)
    (items : List LockedLog.Earlier) (changes : List Roll.Change) :
    Option (Audit.Account c styles) :=
  match rows with
  | [] => a
  | raw :: rest =>
    match LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw with
    | .error _ => none
    | .ok entry =>
      if entry.rowType.val = "ballot-header" then
        match items, epochs[n]? with
        | item :: later, some epoch =>
          match BallotHeader.bind c.version c.history.code entry item.header with
          | .ok h => accountAtEnd epochs tag
              (updateAt tag h.handle a id epoch.checked.election.policy.replacement (.ballot h.revision))
              n rest later changes
          | _ => none
        | _, _ => none
      else if entry.rowType.val = "roll-amend" then
        match changes, epochs[n]? with
        | change :: later, some epoch => accountAtEnd epochs tag
            (updateAt tag change.handle a (·.advance change) epoch.checked.election.policy.replacement
              (.replace change.effect)) n rest items later
        | _, _ => none
      else accountAtEnd epochs tag a (if entry.rowType.val = "definition-amend" then n+1 else n)
        rest items changes

private theorem Trace.lookupEnd (t : Trace r table pos ids rows items changes final reports)
    (tag : Bytes) :
    final[tag]? = accountAtEnd (r.start :: r.view.successors) tag table[tag]? ids.length
      rows items changes := by
  induction t with
  | done => rfl
  | ballot decoded active u _ _ ih =>
    have bound := u.checked.1
    have kind := (BallotHeader.bind_ok bound).2.1
    unfold Result.epochAt? at active
    unfold accountAtEnd
    rw [ih, decoded]
    simp only [kind, ↓reduceIte, active, bound]
    congr 1
    unfold updateAt
    split
    · rename_i hit
      rw [hit, u.changed, u.found]
      simp only [Bind.bind, Option.bind, u.checked.2.2.2.2, Except.toOption, Option.pure_def,
        id_eq, ← u.checked.2.2.1, ← u.immutable]
    · exact u.unchanged tag (by assumption)
  | replace decoded kind active u _ ih =>
    unfold Result.epochAt? at active
    unfold accountAtEnd
    rw [ih, decoded]
    simp only [kind, ↓reduceIte, active, String.reduceEq]
    congr 1
    unfold updateAt
    split
    · rename_i hit
      rw [hit, u.changed, u.found]
      simp only [Bind.bind, Option.bind, u.checked.2.2, Except.toOption, Option.pure_def,
        ← single u.checked.2.1, ← u.immutable]
    · exact u.unchanged tag (by assumption)
  | amend decoded kind _ ih =>
    unfold accountAtEnd
    rw [ih, decoded]
    simp [kind]
  | skip decoded other unrelated fixed _ ih =>
    unfold accountAtEnd
    rw [ih, decoded]
    simp only [other, unrelated, fixed, ↓reduceIte]

theorem Trace.stable_lookup {c' : LockedLog.Config} {styles' : List Definition.Style}
    {initial' final' : Audit.Accounts c' styles'} {reports' : List Receipt}
    {changes' : List Roll.Change}
    (first : Trace r table pos ids rows items changes final reports)
    (second : Trace s initial' pos ids rows items changes' final' reports')
    (stable : Stable r s) (config : c = c') (sameStyles : styles = styles')
    (initial : HEq table initial') (sameChanges : changes = changes') (key : Bytes) :
    HEq (final[key]?) (final'[key]?) := by
  subst c' styles' changes'
  cases eq_of_heq initial
  rw [first.lookupEnd, second.lookupEnd, stable.start, stable.view]

end SafeVote.Format2.AmendedScan

namespace SafeVote.Format2.AdmissionReport
open Profile

private theorem checked_inputs {mode pin code x closed} {v : Checked mode pin code x closed}
    (ok : verify mode pin code x closed = .ok v) :
    v.timeline.start.checked.election.styles.head? = some v.seed ∧
    (RollAmendment.verifyAll 1 code v.timeline.start.checked.election.authorities.rowKeys
      v.timeline.projected).map Subtype.val = .ok v.changes := by
  unfold verify at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · cases ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · rename_i styles
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    split at ok
    · cases ok
    obtain ⟨_, verified, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    cases Profile.Checked.pure_ok.mp ok
    dsimp only at *
    rw [styles, verified]
    exact ⟨rfl, rfl⟩
  · cases ok

private theorem same_index {c d : LockedLog.Config} {ss ts : List Definition.Style}
    {xs : List (Bytes × Bytes)} {l : Audit.AccountIndex c ss xs} {r : Audit.AccountIndex d ts xs}
    (config : c = d) (styles : ss = ts)
    (first : Audit.AccountIndex.build c ss xs = .ok l)
    (second : Audit.AccountIndex.build d ts xs = .ok r) : HEq l.table r.table := by
  subst d ts
  cases Except.ok.inj (first.symm.trans second)
  rfl

theorem renewed_initial {mode pin code x closed} {note : Bytes}
    {v : Checked mode pin code x closed}
    {w : Checked mode pin code {x with rules := {x.rules with note := note}} closed}
    (ok : verify mode pin code x closed = .ok v)
    (next : verify mode pin code {x with rules := {x.rules with note := note}} closed = .ok w)
    (stable : DefinitionTimeline.Stable v.timeline w.timeline) :
    v.seed = w.seed ∧ HEq v.index.table w.index.table ∧ v.changes = w.changes := by
  obtain ⟨seed, changes⟩ := checked_inputs ok
  obtain ⟨seed', changes'⟩ := checked_inputs next
  rw [stable.start] at seed changes
  rw [stable.projected] at changes
  have agree := Option.some.inj (seed.symm.trans seed')
  refine ⟨agree, same_index ?_ ?_ v.built w.built, Except.ok.inj (changes.symm.trans changes')⟩
  · let cfg := fun (start : DefinitionTimeline.Epoch mode) (ceremony : Ceremony.Result)
        (style : Definition.Style) =>
      start.checked.config ⟨ContestProof.digest x.rules.head, ceremony.digest, ceremony.keys,
        ceremony.entries, code⟩ style
    change cfg v.timeline.start v.timeline.ceremony v.seed =
      cfg w.timeline.start w.timeline.ceremony w.seed
    rw [stable.start, stable.ceremony, agree]
  · rw [stable.start]

open DefinitionTimeline

/-- Rechecking the same evidence with another accepted witness note
    preserves the entire lookup interface, independently of the tree
    representation or the identities of the two successful quorums. -/
theorem renewed {mode pin code x closed} {note : Bytes}
    {v : Checked mode pin code x closed}
    {w : Checked mode pin code {x with rules := {x.rules with note := note}} closed}
    (ok : verify mode pin code x closed = .ok v)
    (next : verify mode pin code {x with rules := {x.rules with note := note}} closed = .ok w) :
    Stable v.timeline w.timeline ∧ v.seed = w.seed ∧
      ∀ key : Bytes, HEq (v.final[key]?) (w.final[key]?) := by
  have stable := verifyRows_renewed v.replayed w.replayed
  obtain ⟨same, initial, changes⟩ := renewed_initial ok next stable
  refine ⟨stable, same, v.trace.stable_lookup w.trace stable ?_ ?_ initial changes⟩
  · let cfg := fun (start : Epoch mode) (ceremony : Ceremony.Result) (style : Definition.Style) =>
      start.checked.config ⟨ContestProof.digest x.rules.head, ceremony.digest, ceremony.keys,
        ceremony.entries, code⟩ style
    change cfg v.timeline.start v.timeline.ceremony v.seed =
      cfg w.timeline.start w.timeline.ceremony w.seed
    rw [stable.start, stable.ceremony, same]
  · rw [stable.start]

end SafeVote.Format2.AdmissionReport

namespace SafeVote.Format2.AuthenticatedDraft
open Profile

private theorem transfer {c c' : LockedLog.Config} {ss ss' : List Definition.Style}
    {l : Audit.Accounts c ss} {r : Audit.Accounts c' ss'} {key : Bytes}
    {old : Audit.Account c ss} (config : c = c') (styles : ss = ss') (tables : HEq (l[key]?) (r[key]?))
    (lookup : l[key]? = some old) :
    ∃ new, r[key]? = some new ∧ new.registration.leaf = old.registration.leaf ∧
      new.current.id = old.current.id ∧ new.admission = old.admission := by
  subst c' ss'
  rw [eq_of_heq tables] at lookup
  exact ⟨old, lookup, rfl, rfl, rfl⟩

variable {pin code handle : Digest} {x y : AdmissionWire.Input}
    {before : AdmissionReport.Checked .test pin code x false}
    {after : AdmissionReport.Checked .test pin code y false}
    {credential : Bytes} {a : Authorized before handle credential}

private theorem authorize_again
    (auth : authorize before handle credential = .ok a)
    (view : before.timeline.view = after.timeline.view)
    {old : AccountAt after.final}
    (found : after.final[handle.val]? = some old)
    (leaf : old.registration.leaf = a.old.registration.leaf)
    (cred : old.current.id = a.old.current.id) (state : old.admission = a.old.admission) :
    ∃ b, authorize after handle credential = .ok b ∧ b.style = a.style ∧
      b.old.current.id = a.old.current.id ∧ b.revision = a.revision := by
  have same : current after = current before := by unfold current; rw [view]
  have named := leaf ▸ a.named
  have style : (current after).styles.find? (fun s : Definition.Style =>
      s.ballot.id == old.registration.leaf.styleId) = some a.style := by
    rw [leaf, same]; exact authorize_style auth
  have assigned : a.style.units.contains old.registration.leaf.unitId.val = true := by
    rw [leaf]; exact a.assigned
  have read : Credential.read (current after).policy.allowed
      (current after).authorities.authorities old.current.id credential = .ok a.credential := by
    rw [same, cred]; exact a.read
  have fits : after.timeline.view.ids.length < 2^64 := by rw [← view]; exact a.fits
  have count : a.revision.toNat = old.admission.ballots + 1 := by rw [state]; exact a.consecutive
  have bounded : old.admission.ballots + 1 < 2^64 := by rw [← count]; exact a.revision.toNat_lt
  have revision : (old.admission.ballots + 1).toUInt64 = a.revision := by
    rw [← count]; simp
  have admitted : Admission.step (current after).policy.replacement old.admission
      (.ballot (old.admission.ballots + 1).toUInt64) = .ok a.next := by
    rw [same, revision, state]; exact a.admitted
  unfold authorize
  split
  · rename_i miss
    exact nomatch found.symm.trans miss
  rename_i other lookup
  cases Option.some.inj (found.symm.trans lookup)
  dsimp only
  rw [dite_eq_left named]
  split
  · rename_i miss
    exact nomatch style.symm.trans miss
  rename_i other lookup
  cases Option.some.inj (style.symm.trans lookup)
  rw [dite_eq_left assigned]
  split
  · rename_i miss
    exact nomatch read.symm.trans miss
  rw [dite_eq_left fits, dite_eq_left bounded]
  split
  · rename_i miss
    exact nomatch admitted.symm.trans miss
  exact ⟨_, rfl, rfl, cred, revision⟩

/-- An unchanged replay of the public account table and election rules
    recovers exactly the authorized signing and encryption snapshot. -/
theorem authorize_stable
    (auth : authorize before handle credential = .ok a)
    (stable : DefinitionTimeline.Stable before.timeline after.timeline)
    (head : x.rules.head = y.rules.head)
    (seed : before.seed = after.seed)
    (tables : ∀ key : Bytes, HEq (before.final[key]?) (after.final[key]?)) :
    ∃ b, authorize after handle credential = .ok b ∧ a.snapshot = b.snapshot := by
  obtain ⟨old, found, leaf, id, state⟩ := transfer (l := before.final) (r := after.final)
    (by
      let cfg := fun (start : DefinitionTimeline.Epoch .test) (ceremony : Ceremony.Result)
          (rollHead : Bytes) (style : Definition.Style) =>
        start.checked.config ⟨ContestProof.digest rollHead, ceremony.digest, ceremony.keys,
          ceremony.entries, code⟩ style
      change cfg before.timeline.start before.timeline.ceremony x.rules.head before.seed =
        cfg after.timeline.start after.timeline.ceremony y.rules.head after.seed
      rw [stable.start, stable.ceremony, head, seed])
    (by rw [stable.start]) (tables handle.val) a.found
  obtain ⟨b, ok, style, currentId, revision⟩ := authorize_again auth stable.view found leaf id state
  refine ⟨b, ok, congrArg BallotContext.Request.snapshot ?_⟩
  simp only [Authorized.request,
    stable.start, stable.ceremony, stable.view, head, style, currentId, revision]

end SafeVote.Format2.AuthenticatedDraft

namespace SafeVote.Format2.DraftSession
open Profile

/-- Changing only the signed checkpoint note cannot change the signature
    decision once both reports verify against the same independent pins. -/
theorem replay_renewed_iff {t : Token} {w : Void IO.RealWorld}
    {pin code handle : Digest} {x : AdmissionWire.Input} {note : Bytes}
    {before : AdmissionReport.Checked .test pin code x false}
    {after : AdmissionReport.Checked .test pin code {x with rules := {x.rules with note := note}} false}
    {definition election evidence signature credential : Bytes}
    {a : AuthenticatedDraft.Authorized before handle credential}
    {d : DraftBallot.Reviewed a.snapshot Audit.work}
    {seed : Nonce.Seed} {marks : List (List Nat)}
    (original : AdmissionReport.verify .test pin code x = .ok before)
    (authorized : AuthenticatedDraft.authorize before handle credential = .ok a)
    (prepared : AuthenticatedDraft.prepare a seed marks = .ok d)
    (taken : TookReview (a := a) t w d)
    (pinned : DefinitionReport.digest definition = .ok pin)
    (coded : DefinitionReport.digest election = .ok code)
    (packet : AdmissionWire.read evidence = .ok {x with rules := {x.rules with note := note}})
    (verified : AdmissionReport.verify .test pin code {x with rules := {x.rules with note := note}} =
      .ok after) :
    (∃ c, (finishFrom t definition election evidence signature w).val = .ok c) ↔
    Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
      (DraftBallot.signingInput d) signature SignedBallot.context = true := by
  obtain ⟨stable, seedEq, tables⟩ := AdmissionReport.renewed original verified
  obtain ⟨b, auth, snapshot⟩ :=
    AuthenticatedDraft.authorize_stable authorized stable rfl seedEq tables
  have same : SameCheckpoint before after := ⟨rfl, rfl, stable.origin, stable.size, stable.root⟩
  exact (replay_reauthorized_iff (signature := signature) prepared taken pinned coded packet verified
    auth snapshot).trans (and_iff_right same)

end SafeVote.Format2.DraftSession
