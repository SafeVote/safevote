import SafeVote.Format2.Submission
import SafeVote.Format2.AmendedSource
import SafeVote.Format2.Dispute

/-! # Compare an interrupted submission with one or two witnessed admission histories

The browser saved a head, tracker and signed SVB1 before transmission.
The current SVA1 authenticates the whole log. Its first n entries must hash
to the saved root. Recheck the candidate under the rules and credentials at
that boundary, even when a different entry won the slot. Separately check
the entire replay for the tracker, the same handle and revision, and the
current credential. Neither observation establishes freshness or finality.
-/
namespace SafeVote.Format2.Pending
open Profile
open Lean (Json toJson)

inductive ReceiptSource where
  | cast | history
  deriving DecidableEq

structure ReceiptQuery where
  source : ReceiptSource
  revision : Nat

structure Saved where
  position : Nat
  root : Digest
  tracker : Digest
  ballot : SubmissionWire.Input
  query : Option ReceiptQuery := none

inductive Status where
  | pending | exact | occupied
  deriving DecidableEq, Repr

variable {pin code : Digest} {x : AdmissionWire.Input} {s : Saved}

-- Ballot bodies are dense in header order, not indexed by log position.
def bodyIndex (x : AdmissionWire.Input) (n : Nat) : Nat :=
  (LockedLog.publicHeaders (x.rules.entries.take n)).length

local instance : DecidableEq LockedLog.Earlier := by
  intro a b
  cases a; cases b
  simp only [LockedLog.Earlier.mk.injEq]
  infer_instance

def Matches (x : AdmissionWire.Input) (s : Saved) : Prop :=
  x.rules.entries[s.position]? = some s.ballot.entry ∧
  x.ballots[bodyIndex x s.position]? = some s.ballot.body

private instance (x : AdmissionWire.Input) (s : Saved) : Decidable (Matches x s) := by
  unfold Matches
  infer_instance

def classify (x : AdmissionWire.Input) (s : Saved) : Status :=
  if s.position = x.rules.entries.length then .pending
  else if Matches x s then .exact else .occupied

/-- Use the authenticated epoch at the saved boundary and the same initial
    account table. The full witnessed note remains the only signed checkpoint.
    The prefix view is used only for replay, never as a standalone witness. -/
private def atBoundary (t : DefinitionTimeline.Result .test) (n : Nat)
    (ids : List Digest) (epoch : DefinitionTimeline.Epoch .test) :=
  { t with
    view := {
      current := epoch
      ids
      changes := t.view.changes.take ids.length
      headers := t.view.headers.filter (fun h => h.1 < n)
      successors := t.view.successors.take ids.length } }

def Authorized (v : AdmissionReport.Checked .test pin code x) (s : Saved)
    (h : BallotHeader) : Prop :=
  let rows := x.rules.entries.take s.position
  let ids := DefinitionTimeline.amendmentIds rows
  ∃ epoch, v.timeline.epochAt? ids.length = some epoch ∧
    ∃ table receipts, AmendedScan.Trace (atBoundary v.timeline s.position ids epoch)
      v.index.table 0 [] rows (x.ballots.take (bodyIndex x s.position))
      (v.changes.filter fun change => change.position.toNat < s.position) table receipts ∧
      Nonempty (Audit.Updated table h.handle
        (AmendedAccount.Ballot epoch.checked.election ids s.ballot.decoded s.ballot.body h))

private theorem final_view (v : AdmissionReport.Checked .test pin code x) (n : Nat) :
    let r := v.timeline
    r.epochAt? r.view.ids.length = some r.view.current ∧
    atBoundary r n r.view.ids r.view.current =
      {r with view := {r.view with headers := r.view.headers.filter (fun h => h.1 < n)}} := by
  obtain ⟨active, len, size⟩ := DefinitionTimeline.verifyRows_current v.replayed
  dsimp only [atBoundary, DefinitionTimeline.Result.epochAt?]
  exact ⟨active,
    by rw [List.take_of_length_le (Nat.le_of_eq len), List.take_of_length_le (Nat.le_of_eq size)]⟩

private theorem no_earlier_change {r : DefinitionTimeline.Result .test} {c : LockedLog.Config}
    {styles : List Definition.Style} {table final : Audit.Accounts c styles}
    {pos ids rows items changes receipts n}
    (t : AmendedScan.Trace r table pos ids rows items changes final receipts)
    (le : n ≤ pos) : (changes.filter fun ch => ch.position.toNat < n) = [] := by
  induction t with
  | done => rfl
  | ballot _ _ _ _ _ ih | amend _ _ _ ih | skip _ _ _ _ _ ih => exact ih (by omega)
  | replace _ _ _ u _ ih =>
    rw [List.filter_cons, ite_eq_right (by simp [u.checked.1, Nat.not_lt_of_le le])]
    exact ih (by omega)

-- The full scan has already checked every signature and proof at this
-- position. Split its evidence at the exact signed entry and body. Earlier
-- changes remain in the trace, while later changes have no bearing on it.
private theorem split_hit {r : DefinitionTimeline.Result .test} {c : LockedLog.Config}
    {styles : List Definition.Style} {table final : Audit.Accounts c styles}
    {pos ids rows items changes receipts n} {h : BallotHeader}
    (t : AmendedScan.Trace r table pos ids rows items changes final receipts)
    (bound : BallotHeader.bind c.version c.history.code s.ballot.decoded
      s.ballot.body.header = .ok h)
    (row : rows[n]? = some s.ballot.entry)
    (body : items[(LockedLog.publicHeaders (rows.take n)).length]? = some s.ballot.body)
    (same : ids ++ DefinitionTimeline.amendmentIds (rows.take n) = r.view.ids)
    (last : r.epochAt? r.view.ids.length = some r.view.current)
    (headers : List (Nat × LogEntry)) :
    ∃ pre reports, AmendedScan.Trace {r with view := {r.view with headers}}
      table pos ids (rows.take n) (items.take (LockedLog.publicHeaders (rows.take n)).length)
      (changes.filter fun ch => ch.position.toNat < pos + n) pre reports ∧
      Nonempty (Audit.Updated pre h.handle (AmendedAccount.Ballot
        r.view.current.checked.election r.view.ids s.ballot.decoded s.ballot.body h)) := by
  have header := (BallotHeader.bind_ok bound).2.1
  induction t generalizing n with
  | done => simp at row
  | @ballot table pos ids raw rest item items changes final receipts entry hd epoch kept decoded active u selected tail ih =>
    have kind := (BallotHeader.bind_ok u.checked.1).2.1
    cases n with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at row
      simp only [List.take_zero, LockedLog.publicHeaders, List.filterMap_nil,
        List.length_nil, List.getElem?_cons_zero, Option.some.injEq] at body
      simp only [List.take_zero, DefinitionTimeline.amendmentIds, List.filterMap_nil,
        List.append_nil] at same
      rw [row, s.ballot.parsed, Except.ok.injEq] at decoded
      have eq := u.checked.1
      rw [← decoded, body, bound, Except.ok.injEq] at eq
      rw [same, last, Option.some.injEq] at active
      refine ⟨table, [], ?_, ⟨?_⟩⟩
      · simp only [List.take_zero, LockedLog.publicHeaders, List.filterMap_nil,
          List.length_nil, Nat.add_zero]
        rw [no_earlier_change tail (Nat.le_succ _)]
        exact .done same
      · rw [← same, active, decoded, ← body, eq]
        exact u
    | succ n =>
      obtain ⟨pre, reports, earlier, update⟩ := ih (n := n) row
        (by simpa [LockedLog.publicHeaders, decoded, kind] using body)
        (by simpa [DefinitionTimeline.amendmentIds, decoded, kind] using same)
      refine ⟨pre, ⟨pos, entry.id, hd, kept⟩ :: reports, ?_, update⟩
      simpa [LockedLog.publicHeaders, decoded, kind, Nat.add_assoc, Nat.add_comm 1] using
        AmendedScan.Trace.ballot (r := {r with view := {r.view with headers}})
          decoded active u selected earlier
  | replace decoded kind active u tail ih =>
    cases n with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at row
      rw [row, s.ballot.parsed, Except.ok.injEq] at decoded
      rw [← decoded, header] at kind
      contradiction
    | succ n =>
      obtain ⟨pre, reports, earlier, update⟩ := ih (n := n) row
        (by simpa [LockedLog.publicHeaders, decoded, kind] using body)
        (by simpa [DefinitionTimeline.amendmentIds, decoded, kind] using same)
      refine ⟨pre, reports, ?_, update⟩
      simpa [LockedLog.publicHeaders, decoded, kind, u.checked.1, Nat.add_assoc, Nat.add_comm 1] using
        AmendedScan.Trace.replace (r := {r with view := {r.view with headers}})
          decoded kind active u earlier
  | amend decoded kind tail ih =>
    cases n with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at row
      rw [row, s.ballot.parsed, Except.ok.injEq] at decoded
      rw [← decoded, header] at kind
      contradiction
    | succ n =>
      obtain ⟨pre, reports, earlier, update⟩ := ih (n := n) row
        (by simpa [LockedLog.publicHeaders, decoded, kind] using body)
        (by simpa [DefinitionTimeline.amendmentIds, decoded, kind] using same)
      refine ⟨pre, reports, ?_, update⟩
      simpa [LockedLog.publicHeaders, decoded, kind, Nat.add_assoc, Nat.add_comm 1] using
        AmendedScan.Trace.amend decoded kind earlier
  | skip decoded kind unrelated fixed tail ih =>
    cases n with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at row
      rw [row, s.ballot.parsed, Except.ok.injEq] at decoded
      exact (kind (decoded ▸ header)).elim
    | succ n =>
      obtain ⟨pre, reports, earlier, update⟩ := ih (n := n) row
        (by simpa [LockedLog.publicHeaders, decoded, kind] using body)
        (by simpa [DefinitionTimeline.amendmentIds, decoded, fixed] using same)
      refine ⟨pre, reports, ?_, update⟩
      simpa [LockedLog.publicHeaders, decoded, kind, Nat.add_assoc, Nat.add_comm 1] using
        AmendedScan.Trace.skip decoded kind unrelated fixed earlier

structure Checked (pin code : Digest) (x : AdmissionWire.Input) (s : Saved) where
  audit : AdmissionReport.Checked .test pin code x
  locked : audit.timeline.ceremony.entries.length < s.position
  covered : s.position ≤ x.rules.entries.length
  rooted : Log.mth (x.rules.entries.take s.position) = s.root.val
  identified : s.ballot.decoded.id = s.tracker
  header : BallotHeader
  bound : BallotHeader.bind 1 code s.ballot.decoded s.ballot.body.header = .ok header
  authorized : Authorized audit s header

theorem authorized_of_match (v : AdmissionReport.Checked .test pin code x)
    {h : BallotHeader} (bound : BallotHeader.bind 1 code s.ballot.decoded s.ballot.body.header = .ok h)
    (hit : Matches x s)
    (same : DefinitionTimeline.amendmentIds (x.rules.entries.take s.position) = v.timeline.view.ids) :
    Authorized v s h := by
  obtain ⟨last, view⟩ := final_view v s.position
  have pinned : (BallotContext.History.mk v.timeline.start.pin
      (ContestProof.digest x.rules.head) v.timeline.ceremony.digest v.timeline.ceremony.keys
      [] (by decide)).code = code := (DefinitionTimeline.verifyRows_pins v.replayed).code
  obtain ⟨table, reports, earlier, update⟩ := split_hit (s := s) v.trace
    (pinned.symm ▸ bound) hit.1 hit.2 (by rw [List.nil_append, same]) last
    (v.timeline.view.headers.filter fun h => h.1 < s.position)
  simp only [Nat.zero_add] at earlier
  unfold Authorized
  dsimp only
  rw [same]
  exact ⟨_, last, table, reports, by rw [view]; exact earlier, update⟩

def verify (pin code : Digest) (x : AdmissionWire.Input) (s : Saved) :
    Check (Checked pin code x s) := do
  let v ← AdmissionReport.verify .test pin code x
  let n := s.position
  let rows := x.rules.entries.take n
  if head : v.timeline.ceremony.entries.length < n ∧ n ≤ x.rules.entries.length ∧
      Log.mth rows = s.root.val then
    if tracker : s.ballot.decoded.id = s.tracker then
      let items := x.ballots.take (bodyIndex x n)
      -- Bound the extra prefix replay and candidate work as for Submission.validate.
      let projected : Audit.Input := ⟨x.rows.take n ++ [⟨s.ballot.entry, none⟩],
        x.rules.ceremony, x.rules.note, x.rules.lock, x.rules.head, x.roll,
        items ++ [s.ballot.body]⟩
      require (Audit.fits projected) "limits.exceeded"
      let ids := DefinitionTimeline.amendmentIds rows
      if hit : Matches x s ∧ ids = v.timeline.view.ids then
        match bound : BallotHeader.bind 1 code s.ballot.decoded s.ballot.body.header with
        | .error reason => throw reason
        | .ok h =>
          return ⟨v,head.1,head.2.1,head.2.2,tracker,h,bound,
            authorized_of_match v bound hit.1 hit.2⟩
      else
        match active : v.timeline.epochAt? ids.length with
        | none => throw "amend.chain"
        | some epoch =>
          let t := atBoundary v.timeline n ids epoch
          let changes := v.changes.filter fun change => change.position.toNat < n
          let prior ← AmendedScan.scan t v.index.table rows items changes
          match bound : BallotHeader.bind 1 code s.ballot.decoded s.ballot.body.header with
          | .error reason => throw reason
          | .ok h =>
            have pinned : (BallotContext.History.mk v.timeline.start.pin
                (ContestProof.digest x.rules.head) v.timeline.ceremony.digest v.timeline.ceremony.keys
                [] (by decide)).code = code := (DefinitionTimeline.verifyRows_pins v.replayed).code
            let update ← AmendedAccount.ballot prior.val.1 epoch.checked.election ids
              s.ballot.decoded s.ballot.body h (pinned.symm ▸ bound)
            return ⟨v,head.1,head.2.1,head.2.2,tracker,h,bound,
              epoch,active,prior.val.1,prior.val.2,prior.property,⟨update⟩⟩
    else throw "row.id"
  else throw "log.consistency"

theorem Checked.witnessed (r : Checked pin code x s) :
    let t := r.audit.timeline
    t.start.pin = pin ∧
    ElectionContext.election pin (ContestProof.digest x.rules.head)
      t.ceremony.digest t.ceremony.keys = code ∧
    t.start.checked.election.authorities.trust.verify x.rules.note = .ok t.checkpoint ∧
    x.rules.entries.length = t.checkpoint.checkpoint.size ∧
    Log.mth x.rules.entries = t.checkpoint.checkpoint.root ∧
    (x.rules.entries.take s.position).length = s.position ∧
    Log.mth (x.rules.entries.take s.position) = s.root.val := by
  have h := DefinitionTimeline.verifyRows_pins r.audit.replayed
  refine ⟨h.pin, ?_, h.signed, ?_, ?_, ?_, r.rooted⟩
  · have derived := h.code
    rw [h.pin] at derived
    exact derived
  · rw [← h.entries, List.length_map]
    exact h.length
  · rw [← h.entries]
    exact h.root
  · simp [List.length_take, Nat.min_eq_left r.covered]

theorem Checked.tracked (r : Checked pin code x s) :
    s.ballot.entry = LogEntry.codec.encode s.ballot.decoded ∧
    s.ballot.body.header = BallotHeader.codec.encode r.header ∧
    s.tracker.val = sha (BallotHeader.signingInput 1 code r.header) := by
  obtain ⟨_,_,_,_,body,_,id,_⟩ := BallotHeader.bind_ok r.bound
  exact ⟨s.ballot.canonical, body, r.identified ▸ id⟩

/-- A saved candidate, including one that lost the slot, passed the signed
    ballot checks with the credential and revision active before that slot. -/
theorem Checked.eligible (r : Checked pin code x s) :
    let rows := x.rules.entries.take s.position
    let ids := DefinitionTimeline.amendmentIds rows
    ∃ epoch, r.audit.timeline.epochAt? ids.length = some epoch ∧
      ∃ table receipts, AmendedScan.Trace (atBoundary r.audit.timeline s.position ids epoch)
        r.audit.index.table 0 [] rows (x.ballots.take (bodyIndex x s.position))
        (r.audit.changes.filter fun change => change.position.toNat < s.position) table receipts ∧
      ∃ old, table[r.header.handle.val]? = some old ∧
        r.header.credentialId = old.current.id ∧
        r.header.revision.toNat = old.admission.ballots + 1 ∧
        Nonempty (AmendedAccount.Verified epoch.checked.election ids
          s.ballot.decoded s.ballot.body r.header old) := by
  obtain ⟨epoch,active,table,receipts,prior,⟨update⟩⟩ := r.authorized
  exact ⟨epoch,active,table,receipts,prior,update.old,update.found,
    update.checked.credential,update.checked.revision,update.checked.2.2.2.1⟩

theorem Checked.classification (r : Checked pin code x s) :
    (classify x s = .pending ↔ s.position = x.rules.entries.length) ∧
    (classify x s = .exact ↔ Matches x s) ∧
    (classify x s = .occupied ↔ s.position < x.rules.entries.length ∧ ¬ Matches x s) := by
  have le := r.covered
  by_cases same : s.position = x.rules.entries.length
  · have absent : ¬ Matches x s := by simp [Matches, same]
    simp [classify, same, absent]
  · have lt : s.position < x.rules.entries.length := by omega
    by_cases equal : Matches x s <;> simp [classify, same, equal, lt]

/-- An unfilled slot means the supplied signed checkpoint is exactly the
    saved head. This says nothing about a different or newer checkpoint. -/
theorem Checked.pending_iff (r : Checked pin code x s) :
    classify x s = .pending ↔
      r.audit.timeline.checkpoint.checkpoint.size = s.position ∧
      r.audit.timeline.checkpoint.checkpoint.root = s.root.val := by
  obtain ⟨_,_,_,size,root,_⟩ := r.witnessed
  rw [r.classification.1, ← size, ← root]
  constructor
  · intro same
    have saved := r.rooted
    rw [same, List.take_length] at saved
    exact ⟨same.symm,saved⟩
  · exact fun h => h.1.symm

/-- A later checkpoint can contain additional entries and bodies. Truncating
    both streams immediately after the saved slot reconstructs the exact
    candidate append, including the signature, credential and every part. -/
theorem Checked.exact_prefix (r : Checked pin code x s) (hit : classify x s = .exact) :
    let rows := x.rules.entries
    let i := bodyIndex x s.position
    rows.take (s.position + 1) = rows.take s.position ++ [s.ballot.entry] ∧
    x.ballots.take (i + 1) = x.ballots.take i ++ [s.ballot.body] ∧
    Log.mth (rows.take s.position ++ [s.ballot.entry]) =
      Log.mth (rows.take (s.position + 1)) := by
  obtain ⟨row, body⟩ := r.classification.2.1.mp hit
  simp only [List.take_add_one, row, body, Option.toList_some, and_self]

/-- For an immediate cast response the candidate append itself, without
    any later entries, hashes to the authenticated checkpoint root. -/
theorem Checked.cast_root (r : Checked pin code x s) (hit : classify x s = .exact)
    (immediate : r.audit.timeline.checkpoint.checkpoint.size = s.position + 1) :
    Log.mth (x.rules.entries.take s.position ++ [s.ballot.entry]) =
      r.audit.timeline.checkpoint.checkpoint.root := by
  obtain ⟨_,_,_,size,root,_⟩ := r.witnessed
  rw [← (r.exact_prefix hit).1, ← immediate, ← size, List.take_length, root]

-- Read the receipt from the verified scan in the opposite direction to a
-- tracker lookup. The dense index advances only at ballot-header entries.
private theorem receiptAt {mode : Definition.Mode} {c : LockedLog.Config}
    {styles : List Definition.Style} {t : DefinitionTimeline.Result mode}
    {table final : Audit.Accounts c styles} {pos ids rows items changes receipts n}
    {h : BallotHeader}
    (trace : AmendedScan.Trace t table pos ids rows items changes final receipts)
    (bound : BallotHeader.bind c.version c.history.code s.ballot.decoded
      s.ballot.body.header = .ok h)
    (row : rows[n]? = some s.ballot.entry)
    (body : items[(LockedLog.publicHeaders (rows.take n)).length]? = some s.ballot.body) :
    ∃ kept, receipts[(LockedLog.publicHeaders (rows.take n)).length]? =
      some ⟨pos + n, s.ballot.decoded.id, h, kept⟩ := by
  have header := (BallotHeader.bind_ok bound).2.1
  induction trace generalizing n with
  | done => simp at row
  | ballot decoded _ u _ _ ih =>
    have kind := (BallotHeader.bind_ok u.checked.1).2.1
    cases n with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at row
      simp only [List.take_zero, LockedLog.publicHeaders, List.filterMap_nil,
        List.length_nil, List.getElem?_cons_zero, Option.some.injEq] at body
      rw [row, s.ballot.parsed, Except.ok.injEq] at decoded
      have same := u.checked.1
      rw [← decoded, body, bound, Except.ok.injEq] at same
      exact ⟨_, by rw [decoded, same]; rfl⟩
    | succ n =>
      simpa [LockedLog.publicHeaders, decoded, kind, Nat.add_assoc, Nat.add_comm 1] using
        ih (n := n) row (by simpa [LockedLog.publicHeaders, decoded, kind] using body)
  | replace decoded kind _ _ _ ih | amend decoded kind _ ih | skip decoded kind _ _ _ ih =>
    cases n with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at row
      rw [row, s.ballot.parsed, Except.ok.injEq] at decoded
      rw [← decoded, header] at kind
      simp at kind
    | succ n =>
      simpa [LockedLog.publicHeaders, decoded, kind, Nat.add_assoc, Nat.add_comm 1] using
        ih (n := n) row (by simpa [LockedLog.publicHeaders, decoded, kind] using body)

/-- The ordinary whole-history audit itself issued this receipt at exactly
    the saved position, with the same tracker and signed header. This does
    not imply that the ballot survived later changes or counted. -/
theorem Checked.exact_receipt (r : Checked pin code x s) (hit : classify x s = .exact) :
    ∃ kept, r.audit.receipts[bodyIndex x s.position]? =
      some ⟨s.position, s.tracker, r.header, kept⟩ := by
  obtain ⟨row, body⟩ := r.classification.2.1.mp hit
  obtain ⟨_,_,_,_,_,⟨update⟩⟩ := r.authorized
  simpa only [bodyIndex, Nat.zero_add, r.identified] using
    receiptAt (s := s) r.audit.trace update.checked.1 row body

/-- Unlike the exact slot check, a tracker match includes a new signature
    on the same statement or an admission later in the witnessed history.
    A different credential can be replaced again. Only a consumed revision
    rules the saved ballot out of every legal continuation of this replay. -/
inductive Resolution where
  | seen | displaced | changed | unresolved
  deriving DecidableEq, Repr

def resolve (r : Checked pin code x s) : Resolution :=
  if r.audit.receipts.any (fun b => b.tracker == s.tracker) then .seen
  else if r.audit.receipts.any (fun b => b.header.handle == r.header.handle &&
      b.header.revision == r.header.revision) then .displaced
  else match r.audit.final[r.header.handle.val]? with
    | some a => if a.current.id ≠ r.header.credentialId then .changed else .unresolved
    | none => .unresolved

def Resolution.name : Resolution → String
  | .seen => "seen"
  | .displaced => "displaced"
  | .changed => "changed"
  | .unresolved => "unresolved"

theorem Checked.seen_iff (r : Checked pin code x s) :
    resolve r = .seen ↔ s.tracker ∈ r.audit.receipts.map AmendedScan.Receipt.tracker := by
  simp only [resolve, List.any_eq_true, beq_iff_eq, List.mem_map]
  split
  · exact iff_of_true rfl (by assumption)
  · rename_i missed
    split <;> simp [missed]
    split <;> (try split) <;> simp

theorem Checked.exact_seen (r : Checked pin code x s) (hit : classify x s = .exact) :
    resolve r = .seen := by
  obtain ⟨kept, found⟩ := r.exact_receipt hit
  exact r.seen_iff.mpr (List.mem_map.mpr ⟨_, List.mem_iff_getElem?.mpr ⟨_,found⟩, rfl⟩)

private theorem saved_header (r : Checked pin code x s) {rows : List Bytes}
    (present : s.ballot.entry ∈ rows) : s.ballot.decoded ∈ LockedLog.publicHeaders rows := by
  exact List.mem_filterMap.mpr ⟨_, present, by simp [s.ballot.parsed, (BallotHeader.bind_ok r.bound).2.1]⟩

/-- An absent tracker excludes the original raw entry everywhere in the
    witnessed log, including positions later than the interrupted cast. -/
theorem Checked.absent (r : Checked pin code x s) (miss : resolve r ≠ .seen) :
    s.ballot.entry ∉ x.rules.entries := by
  intro present
  apply miss
  rw [r.seen_iff, r.audit.trace.consumed.1]
  exact List.mem_map.mpr ⟨_, saved_header r present, r.identified⟩

theorem Checked.displaced_iff (r : Checked pin code x s) :
    resolve r = .displaced ↔
      s.tracker ∉ r.audit.receipts.map AmendedScan.Receipt.tracker ∧
      ∃ b ∈ r.audit.receipts, b.header.handle = r.header.handle ∧
        b.header.revision = r.header.revision := by
  simp only [resolve, List.any_eq_true, Bool.and_eq_true, beq_iff_eq, List.mem_map]
  split
  · simp [*]
  · rename_i missed
    split
    · simp [*]
    · simp [*]
      split <;> (try split) <;> simp

theorem Checked.changed_iff (r : Checked pin code x s) :
    resolve r = .changed ↔
      s.tracker ∉ r.audit.receipts.map AmendedScan.Receipt.tracker ∧
      (¬ ∃ b ∈ r.audit.receipts, b.header.handle = r.header.handle ∧
        b.header.revision = r.header.revision) ∧
      ∃ a, r.audit.final[r.header.handle.val]? = some a ∧ a.current.id ≠ r.header.credentialId := by
  simp only [resolve, List.any_eq_true, Bool.and_eq_true, beq_iff_eq, List.mem_map]
  split
  · simp [*]
  · split
    · simp [*]
    · split <;> simp [*]

-- Project only the two public fields whose pair cannot recur. The default
-- is unreachable on a successful scan, as shown by the equality below.
private noncomputable def slot (e : LogEntry) : Bytes × UInt64 :=
  match e.publicFields with
  | [.bytes handle, _, _, .uint revision] => (handle, revision)
  | _ => (ByteArray.empty, 0)

private noncomputable def receiptSlot (b : AmendedScan.Receipt) := (b.header.handle.val, b.header.revision)

private theorem bound_slot {version election e body h}
    (bound : BallotHeader.bind version election e body = .ok h) :
    slot e = (h.handle.val, h.revision) := by
  obtain ⟨_,_,_,_,_,_,_,fields⟩ := BallotHeader.bind_ok bound
  rw [slot, fields]; rfl

private theorem slots {mode c styles} {t : DefinitionTimeline.Result mode}
    {table final : Audit.Accounts c styles} {pos ids rows items changes receipts}
    (trace : AmendedScan.Trace t table pos ids rows items changes final receipts) :
    (LockedLog.publicHeaders rows).map slot = receipts.map receiptSlot ∧
      (receipts.map receiptSlot).Nodup := by
  induction trace with
  | done => simp [LockedLog.publicHeaders]
  | @ballot _ _ _ _ _ _ _ _ _ _ _ h _ _ decoded _ u _ tail ih =>
    constructor
    · simp [LockedLog.publicHeaders, decoded, (BallotHeader.bind_ok u.checked.1).2.1,
        bound_slot u.checked.1, ← ih.1, receiptSlot]
    · refine List.nodup_cons.mpr ⟨?_,ih.2⟩
      intro used
      obtain ⟨b, mem, eq⟩ := List.mem_map.mp used
      obtain ⟨i, hit⟩ := List.getElem?_of_mem mem
      obtain ⟨old, found, _, rev⟩ := tail.accountAt hit
      have handle : b.header.handle.val = h.handle.val := congrArg Prod.fst eq
      have same : b.header.revision = h.revision := congrArg Prod.snd eq
      rw [handle, u.changed] at found
      cases Option.some.inj found
      have step := u.checked.2.2.2.2
      simp only [Admission.step] at step
      split at step
      · cases step
      · split at step
        · have count := congrArg Admission.State.ballots (Except.ok.inj step)
          change h.revision.toNat = _ at count
          rw [same, ← count] at rev
          omega
        · cases step
  | replace decoded kind _ _ _ ih | amend decoded kind _ ih | skip decoded kind _ _ _ ih =>
    simpa [LockedLog.publicHeaders, decoded, kind] using ih

/-- Every legal continuation of these exact log bytes still excludes the
    saved entry. Even restoring the original credential cannot reset the
    revision, and later amendments can change which contest parts survive. -/
theorem Checked.displaced_excludes (r : Checked pin code x s) (hit : resolve r = .displaced)
    {y : AdmissionWire.Input} {closed : Bool} (later : AdmissionReport.Checked .test pin code y closed)
    {extra : List Bytes} (extendsLog : y.rules.entries = x.rules.entries ++ extra) :
    s.ballot.entry ∉ y.rules.entries := by
  obtain ⟨_, b, mem, handle, revision⟩ := r.displaced_iff.mp hit
  have used : (r.header.handle.val, r.header.revision) ∈ (LockedLog.publicHeaders x.rules.entries).map slot := by
    rw [(slots r.audit.trace).1]
    exact List.mem_map.mpr ⟨_, mem, by simp [receiptSlot, handle, revision]⟩
  obtain ⟨eq, unique⟩ := slots later.trace
  rw [← eq, extendsLog, LockedLog.publicHeaders, List.filterMap_append, List.map_append] at unique
  rw [extendsLog, List.mem_append]
  rintro (earlier | appended)
  · exact r.absent (by simp [hit]) earlier
  · exact (List.nodup_append.mp unique).2.2 _ used _
      (List.mem_map.mpr ⟨_, saved_header r appended, bound_slot r.bound⟩) rfl

-- Proof-only projection of the account's current id. The trace supplies
-- the matching old id. A change for a different handle has no effect.
private noncomputable def advance (tag : Digest) (key : Option Digest) (ch : Roll.Change) : Option Digest :=
  if ch.handle = tag ∧ key = some ch.oldId then some ch.newId else key

private theorem keyAtEnd {mode c styles} {t : DefinitionTimeline.Result mode}
    {table final : Audit.Accounts c styles} {pos ids rows items changes receipts}
    (trace : AmendedScan.Trace t table pos ids rows items changes final receipts) (tag : Digest) :
    (final[tag.val]?).map (·.current.id) =
      changes.foldl (advance tag) ((table[tag.val]?).map (·.current.id)) := by
  induction trace with
  | done => rfl
  | amend _ _ _ ih | skip _ _ _ _ _ ih => exact ih
  | @ballot _ _ _ _ _ _ _ _ _ _ _ h _ _ _ _ u _ _ ih =>
    by_cases same : tag = h.handle
    · rw [ih, same, u.changed, u.found, Option.map_some, Option.map_some, u.checked.2.2.1]
    · rw [ih, u.unchanged _ (fun eq => same (Subtype.ext eq))]
  | @replace _ _ _ _ _ _ ch _ _ _ _ _ _ _ _ u _ ih =>
    rw [ih, List.foldl_cons, advance]
    by_cases same : tag = ch.handle
    · have step : ch.oldId = u.old.current.id ∧ u.next.current.id = ch.newId := by
        have chain := u.checked.2.1
        generalize u.next.current = next at chain ⊢
        cases chain with
        | step valid tail => cases tail; exact ⟨valid.replaces.2, rfl⟩
      rw [same, u.changed, u.found, Option.map_some, Option.map_some, step.1,
        step.2, ite_eq_left ⟨rfl,rfl⟩]
    · rw [u.unchanged _ (fun eq => same (Subtype.ext eq)), ite_eq_right (fun h => same h.1.symm)]

private theorem splitChanges {mode c styles} {t : DefinitionTimeline.Result mode}
    {table final : Audit.Accounts c styles} {pos ids rows items changes receipts}
    (trace : AmendedScan.Trace t table pos ids rows items changes final receipts) (n : Nat) :
    (∀ ch ∈ changes, pos ≤ ch.position.toNat) ∧
      ∃ later, changes = (changes.filter fun ch => ch.position.toNat < n) ++ later ∧
        ∀ ch ∈ later, n ≤ ch.position.toNat := by
  induction trace with
  | done => exact ⟨by simp, [], by simp⟩
  | ballot _ _ _ _ _ ih | amend _ _ _ ih | skip _ _ _ _ _ ih =>
    exact ⟨fun ch mem => Nat.le_of_succ_le (ih.1 ch mem), ih.2⟩
  | @replace _ i _ _ _ _ ch rest _ _ _ _ _ _ _ u _ ih =>
    have bound : ∀ a ∈ ch :: rest, i ≤ a.position.toNat := by
      intro a mem
      rcases List.mem_cons.mp mem with rfl | mem
      · exact Nat.le_of_eq u.checked.1.symm
      · exact Nat.le_of_succ_le (ih.1 a mem)
    refine ⟨bound, ?_⟩
    by_cases early : ch.position.toNat < n
    · obtain ⟨later, eq, ordered⟩ := ih.2
      exact ⟨later, by simpa [early] using congrArg (List.cons ch) eq, ordered⟩
    · have after : ∀ a ∈ ch :: rest, n ≤ a.position.toNat :=
        fun a mem => Nat.le_trans (by have := u.checked.1; omega) (bound a mem)
      refine ⟨ch :: rest, ?_, after⟩
      rw [List.filter_eq_nil_iff.mpr (by simpa using after), List.nil_append]

private theorem departure {tag key : Digest} {changes : List Roll.Change}
    (diff : changes.foldl (advance tag) (some key) ≠ some key) :
    ∃ ch ∈ changes, ch.handle = tag ∧ ch.oldId = key ∧ ch.newId ≠ key := by
  induction changes with
  | nil => exact False.elim (diff rfl)
  | cons ch rest ih =>
    by_cases same : advance tag (some key) ch = some key
    · rw [List.foldl_cons, same] at diff
      obtain ⟨a, mem, h⟩ := ih diff
      exact ⟨a, .tail _ mem, h⟩
    · unfold advance at same
      split at same
      · rename_i step
        exact ⟨ch, .head _, step.1, (Option.some.inj step.2).symm, fun eq => same (congrArg some eq)⟩
      · exact False.elim (same rfl)

/-- The signed change list actually contains a transition away from the
    credential that authorized the saved ballot, at or after its slot.
    The same id could be issued again in a later checkpoint. -/
theorem Checked.changed_after (r : Checked pin code x s) (hit : resolve r = .changed) :
    ∃ ch ∈ r.audit.changes, s.position ≤ ch.position.toNat ∧ ch.handle = r.header.handle ∧
      ch.oldId = r.header.credentialId ∧ ch.newId ≠ r.header.credentialId := by
  obtain ⟨_, _, account, current, diff⟩ := r.changed_iff.mp hit
  obtain ⟨_, _, _, _, prior, old, found, credential, _⟩ := r.eligible
  have earlier := keyAtEnd prior r.header.handle
  have now := keyAtEnd r.audit.trace r.header.handle
  obtain ⟨_, later, eq, ordered⟩ := splitChanges r.audit.trace s.position
  rw [found, Option.map_some, ← credential] at earlier
  rw [current, Option.map_some, eq, List.foldl_append, ← earlier] at now
  obtain ⟨ch, mem, h⟩ := departure (tag := r.header.handle) (key := r.header.credentialId)
    (changes := later) (by rw [← now]; exact fun eq => diff (Option.some.inj eq))
  exact ⟨ch, by rw [eq]; exact List.mem_append_right _ mem, ordered ch mem, h⟩

/-- The ordinary admission verifier cannot authorize these exact bytes
    against this checkpoint. No claim is made about a later reissue. -/
theorem Checked.changed_ineligible (r : Checked pin code x s) (hit : resolve r = .changed) :
    ¬ Nonempty (Submission.Candidate r.audit s.ballot) := by
  rintro ⟨candidate⟩
  obtain ⟨_, _, account, current, diff⟩ := r.changed_iff.mp hit
  obtain ⟨_,_,_,limit,body,_⟩ := BallotHeader.bind_ok r.bound
  obtain ⟨_,_,_,_,other,_⟩ := BallotHeader.bind_ok candidate.update.checked.1
  have same : r.header = candidate.header :=
    BallotHeader.codec.encode_injective
      (by rw [← body]; exact Nat.lt_of_le_of_lt limit (by decide)) (body.symm.trans other)
  rw [same, candidate.update.found] at current
  cases Option.some.inj current
  apply diff
  rw [same]
  exact candidate.transition.2.1.symm

/-- A receipt attests the exact saved ballot at its original position.
    An independently read history may have grown since that append. -/
private def ReceiptQuery.decision (q : ReceiptQuery) (status : Status)
    (revision position size : Nat) : Bool :=
  decide (status = .exact ∧ revision = q.revision ∧ (q.source = .cast → size = position + 1))

def confirms (r : Checked pin code x s) (q : ReceiptQuery) : Bool :=
  q.decision (classify x s) r.header.revision.toNat s.position r.audit.timeline.checkpoint.checkpoint.size

theorem confirms_iff (r : Checked pin code x s) (q : ReceiptQuery) :
    confirms r q = true ↔ Matches x s ∧ r.header.revision.toNat = q.revision ∧
      (q.source = .cast → r.audit.timeline.checkpoint.checkpoint.size = s.position + 1) := by
  simp only [confirms, ReceiptQuery.decision, decide_eq_true_eq, r.classification.2.1]

theorem confirms_receipt (r : Checked pin code x s) (q : ReceiptQuery) (yes : confirms r q = true) :
    resolve r = .seen ∧ ∃ kept, r.audit.receipts[bodyIndex x s.position]? =
      some ⟨s.position, s.tracker, r.header, kept⟩ := by
  have hit := r.classification.2.1.mpr ((confirms_iff r q).mp yes).1
  exact ⟨r.exact_seen hit, r.exact_receipt hit⟩

def maxBytes : Nat := 72 + SubmissionWire.maxBytes + DefinitionWire.maxBytes

def maxPairBytes : Nat := maxBytes + 4 + DefinitionWire.maxBytes

-- Both forms start with the same saved position, root, tracker and SVB1.
-- Bound all packet lengths before invoking any of the evidence readers.
private def readStart (input : Bytes) (limit : Nat) (single : Bool) :
    Check (Nat × Option ReceiptQuery × Digest × Digest × Bytes × PacketReader.Cursor) := do
  require (input.size ≤ limit) "limits.exceeded"
  require (72 ≤ input.size) "invalid-wire"
  -- A legacy position is u32. A single-source receipt query uses C or H,
  -- a zero-based revision byte, and a u16 position in that same slot.
  let tag := input[0]!
  let source : Option ReceiptSource := if single && tag == 67 then some .cast
    else if single && tag == 72 then some .history else none
  let query := source.map fun src => (⟨src, input[1]!.toNat + 1⟩ : ReceiptQuery)
  let n := if query.isSome then input[2]!.toNat * 256 + input[3]!.toNat else HistoryWire.word input 0
  require (n ≤ 256) "limits.exceeded"
  require (0 < n) "invalid-wire"
  let root ← DefinitionReport.digest (input.extract 4 36)
  let tracker ← DefinitionReport.digest (input.extract 36 68)
  let (raw,cursor) ← (PacketReader.frame SubmissionWire.maxBytes).run
    {input, pos := 68, remaining := SubmissionWire.maxBytes}
  return (n,query,root,tracker,raw,cursor)

/-- The complete SVA1 occupies the remainder of a single-source request. -/
def read (input : Bytes) : Check (Saved × AdmissionWire.Input) := do
  let (n,query,root,tracker,raw,cursor) ← readStart input maxBytes true
  require (input.size - cursor.pos ≤ DefinitionWire.maxBytes) "limits.exceeded"
  let ballot ← SubmissionWire.read raw
  let history ← AdmissionWire.read (input.extract cursor.pos input.size)
  return (⟨n,root,tracker,ballot,query⟩,history)

/-- In a pair the first SVA1 is framed and the second occupies the remainder.
    Each of the three packets has its own independent 16 MiB allowance. -/
def readPair (input : Bytes) : Check (Saved × AdmissionWire.Input × AdmissionWire.Input) := do
  let (n,_,root,tracker,raw,cursor) ← readStart input maxPairBytes false
  let (first,last) ← (PacketReader.frame DefinitionWire.maxBytes false).run cursor
  require (input.size - last.pos ≤ DefinitionWire.maxBytes) "limits.exceeded"
  require (0 < raw.size && 0 < first.size && last.pos < input.size) "invalid-wire"
  let ballot ← SubmissionWire.read raw
  let x ← AdmissionWire.read first
  let y ← AdmissionWire.read (input.extract last.pos input.size)
  return (⟨n,root,tracker,ballot,none⟩,x,y)

def reportJson (r : Checked pin code x s) : Json :=
  let checkpoint := r.audit.timeline.checkpoint.checkpoint
  let classified := classify x s
  let status := match classified with
    | .pending => "pending"
    | .exact => "exact"
    | .occupied => "occupied"
  let outcome := s.query.toList.map fun q =>
    ("confirmed", toJson (q.decision classified r.header.revision.toNat s.position checkpoint.size))
  Json.mkObj (outcome ++ [("status",toJson status), ("resolution",toJson (resolve r).name),
    ("position",toJson s.position),
    ("revision",toJson r.header.revision.toNat), ("size",toJson checkpoint.size),
    ("root",toJson (Hash.Sha256.Hex.encode checkpoint.root))])

def report (r : Checked pin code x s) : String := (reportJson r).compress

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let (s,x) ← read input
  return report (← verify pin code x s)

/-- The public report uses only the checks performed on the two packets
    decoded from this request under the independently supplied test pins. -/
theorem check_ok {mode : UInt32} {definitionPin electionCode input : Bytes} {output : String}
    (ok : check mode definitionPin electionCode input = .ok output) :
    mode = 0 ∧ ∃ pin code s x, DefinitionReport.digest definitionPin = .ok pin ∧
      DefinitionReport.digest electionCode = .ok code ∧ read input = .ok (s,x) ∧
      ∃ r, verify pin code x s = .ok r ∧ output = report r := by
  unfold check at ok
  obtain ⟨_, test, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨pin, pinned, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨code, election, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨s,x⟩, parsed, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨r, checked, returned⟩ := Profile.Checked.bind_ok.mp ok
  exact ⟨eq_of_beq (Profile.Checked.require_ok.mp test), pin, code, s, x, pinned,
    election, parsed, r, checked, (Profile.Checked.pure_ok.mp returned).symm⟩

inductive Relation where
  | same | firstShorter | secondShorter | fork (firstDifference : Nat)
  deriving DecidableEq, Repr

/-- Compare complete original log entries, independently of the signatures
    on the two checkpoint notes. A difference in the overlap takes priority. -/
def relation (first second : List Bytes) : Relation :=
  match Dispute.compareHistory first second with
  | (.divergent, some i) => .fork i
  | (.extendsPastClose, _) => .secondShorter
  | _ => if first.length < second.length then .firstShorter else .same

def Relation.name : Relation → String
  | .same => "same"
  | .firstShorter => "first-shorter"
  | .secondShorter => "second-shorter"
  | .fork _ => "fork"

def Relation.firstDifference : Relation → Option Nat
  | .fork i => some i
  | _ => none

def reportPair {y : AdmissionWire.Input} (first : Checked pin code x s)
    (second : Checked pin code y s) : String :=
  let compared := relation x.rules.entries y.rules.entries
  (Json.mkObj [("first", reportJson first), ("second", reportJson second),
    ("relation", toJson compared.name), ("firstDifference", toJson compared.firstDifference)]).compress

def checkPair (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let (s,x,y) ← readPair input
  let first ← verify pin code x s
  let second ← verify pin code y s
  return reportPair first second

/-- The pair is reported only after both full replays and both candidate
    checks succeed with the very same pins, saved packet and signed header. -/
theorem checkPair_ok {mode : UInt32} {definitionPin electionCode input : Bytes} {output : String}
    (ok : checkPair mode definitionPin electionCode input = .ok output) :
    mode = 0 ∧ ∃ pin code s x y, DefinitionReport.digest definitionPin = .ok pin ∧
      DefinitionReport.digest electionCode = .ok code ∧ readPair input = .ok (s,x,y) ∧
      ∃ first second, verify pin code x s = .ok first ∧ verify pin code y s = .ok second ∧
        first.header = second.header ∧ output = reportPair first second := by
  unfold checkPair at ok
  obtain ⟨_, test, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨pin, pinned, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨code, election, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨s,x,y⟩, parsed, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨first, a, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨second, b, returned⟩ := Profile.Checked.bind_ok.mp ok
  exact ⟨eq_of_beq (Profile.Checked.require_ok.mp test), pin, code, s, x, y,
    pinned, election, parsed, first, second, a, b, Except.ok.inj (first.bound.symm.trans second.bound),
    (Profile.Checked.pure_ok.mp returned).symm⟩

inductive Compared (a b : List Bytes) : Relation → Prop where
  | same (equal : a = b) : Compared a b .same
  | firstShorter (strict : a.length < b.length) (shared : b.take a.length = a) :
      Compared a b .firstShorter
  | secondShorter (strict : b.length < a.length) (shared : a.take b.length = b) :
      Compared a b .secondShorter
  | fork (i : Nat) (left : i < a.length) (right : i < b.length)
      (earlier : ∀ j < i, a[j]? = b[j]?) (different : a[i]? ≠ b[i]?) :
      Compared a b (.fork i)

/-- In particular, unequal lengths alone do not establish a prefix, and
    the reported fork position is the first differing entry of the overlap. -/
theorem relation_classified (a b : List Bytes) : Compared a b (relation a b) := by
  unfold relation
  have facts := Dispute.compareHistory_classified a b
  generalize Dispute.compareHistory a b = result at facts ⊢
  cases facts with
  | consistent shared =>
    by_cases strict : a.length < b.length
    · simpa [strict] using Compared.firstShorter strict shared
    · rw [List.take_of_length_le (Nat.le_of_not_lt strict)] at shared
      simpa [strict] using Compared.same shared.symm
  | extendsPastClose shared strict => exact .secondShorter strict shared
  | divergent i shared left right different =>
    refine .fork i left right ?_ different
    intro j before
    simpa [List.getElem?_take, before] using congrArg (fun xs => xs[j]?) shared

private theorem prefix_displacement {y : AdmissionWire.Input}
    (a : Checked pin code x s) (b : Checked pin code y s)
    (shared : y.rules.entries.take x.rules.entries.length = x.rules.entries) :
    (resolve a = .displaced → s.ballot.entry ∉ y.rules.entries) ∧
    (resolve b = .displaced → s.ballot.entry ∉ x.rules.entries) := by
  have ext := List.take_append_drop x.rules.entries.length y.rules.entries
  rw [shared] at ext
  exact ⟨fun hit => a.displaced_excludes hit b.audit ext.symm,
    fun hit mem => b.absent (by simp [hit]) (ext ▸ List.mem_append_left _ mem)⟩

/-- If either history has consumed this revision with a different tracker,
    the exact saved entry is absent from both comparable views. A fork gives
    no such cross-history guarantee. -/
theorem compatible_displacement {y : AdmissionWire.Input}
    (a : Checked pin code x s) (b : Checked pin code y s)
    (compatible : (relation x.rules.entries y.rules.entries).firstDifference = none)
    (hit : resolve a = .displaced ∨ resolve b = .displaced) :
    s.ballot.entry ∉ x.rules.entries ∧ s.ballot.entry ∉ y.rules.entries := by
  have facts := relation_classified x.rules.entries y.rules.entries
  generalize relation x.rules.entries y.rules.entries = result at facts compatible
  have cross : (resolve a = .displaced → s.ballot.entry ∉ y.rules.entries) ∧
      (resolve b = .displaced → s.ballot.entry ∉ x.rules.entries) := by
    cases facts with
    | same equal => exact prefix_displacement a b (by rw [equal, List.take_length])
    | firstShorter _ shared => exact prefix_displacement a b shared
    | secondShorter _ shared => exact (prefix_displacement b a shared).symm
    | fork => contradiction
  rcases hit with left | right
  · exact ⟨a.absent (by simp [left]), cross.1 left⟩
  · exact ⟨cross.2 right, b.absent (by simp [right])⟩

private def respond (limit : Nat) (run : UInt32 → Bytes → Bytes → Bytes → Check String)
    (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + limit then "refuse limits.exceeded"
  else
    match run mode (input.extract 0 32) (input.extract 32 64) (input.extract 64 input.size) with
    | .ok result => result
    | .error reason => "refuse " ++ reason

@[export safevote_lean_pending_v1]
def reply (mode : UInt32) (input : Bytes) : String := respond maxBytes check mode input

@[export safevote_lean_pending_pair_v1]
def replyPair (mode : UInt32) (input : Bytes) : String := respond maxPairBytes checkPair mode input

end SafeVote.Format2.Pending
