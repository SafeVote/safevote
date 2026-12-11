import SafeVote.Format2.Submission

/-! # Compare an interrupted submission with one witnessed admission history

The browser saved a head, tracker and signed SVB1 before transmission.
The current SVA1 authenticates the whole log. Its first n entries must hash
to the saved root. Recheck the candidate under the rules and credentials at
that boundary, even when a different entry won the slot. A result describes
this slot in this view only. It establishes neither freshness nor finality.
-/
namespace SafeVote.Format2.Pending
open Profile
open Lean (Json toJson)

structure Saved where
  position : Nat
  root : Digest
  tracker : Digest
  ballot : SubmissionWire.Input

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

structure Checked (pin code : Digest) (x : AdmissionWire.Input) (s : Saved) where
  audit : AdmissionReport.Checked .test pin code x
  locked : audit.timeline.ceremony.entries.length < s.position
  covered : s.position ≤ x.rules.entries.length
  rooted : Log.mth (x.rules.entries.take s.position) = s.root.val
  identified : s.ballot.decoded.id = s.tracker
  header : BallotHeader
  bound : BallotHeader.bind 1 code s.ballot.decoded s.ballot.body.header = .ok header
  authorized : Authorized audit s header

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

def maxBytes : Nat := 72 + SubmissionWire.maxBytes + DefinitionWire.maxBytes

/-- u32 size, root, tracker, framed SVB1, then the complete SVA1 remainder.
    Each packet has its own 16 MiB allowance. No private fields are echoed. -/
def read (input : Bytes) : Check (Saved × AdmissionWire.Input) := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  require (72 ≤ input.size) "invalid-wire"
  let n := HistoryWire.word input 0
  require (n ≤ 256) "limits.exceeded"
  require (0 < n) "invalid-wire"
  let root ← DefinitionReport.digest (input.extract 4 36)
  let tracker ← DefinitionReport.digest (input.extract 36 68)
  let (raw,cursor) ← (PacketReader.frame SubmissionWire.maxBytes).run
    {input, pos := 68, remaining := SubmissionWire.maxBytes}
  require (input.size - cursor.pos ≤ DefinitionWire.maxBytes) "limits.exceeded"
  let ballot ← SubmissionWire.read raw
  let history ← AdmissionWire.read (input.extract cursor.pos input.size)
  return (⟨n,root,tracker,ballot⟩,history)

def report (r : Checked pin code x s) : String :=
  let checkpoint := r.audit.timeline.checkpoint.checkpoint
  let status := match classify x s with
    | .pending => "pending"
    | .exact => "exact"
    | .occupied => "occupied"
  (Json.mkObj [("status",toJson status), ("position",toJson s.position),
    ("revision",toJson r.header.revision.toNat), ("size",toJson checkpoint.size),
    ("root",toJson (Hash.Sha256.Hex.encode checkpoint.root))]).compress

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

@[export safevote_lean_pending_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  if input.size < 64 then "refuse invalid-wire"
  else if input.size > 64 + maxBytes then "refuse limits.exceeded"
  else
    match check mode (input.extract 0 32) (input.extract 32 64) (input.extract 64 input.size) with
    | .ok result => result
    | .error reason => "refuse " ++ reason

end SafeVote.Format2.Pending
