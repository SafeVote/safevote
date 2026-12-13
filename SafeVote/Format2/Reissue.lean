import SafeVote.Format2.Recording

/-! # Witnessed replacement of one credential in a synthetic election

The request contains the existing SVA1, the signed roll amendment, and the
new credential. No entry, position or key policy comes from the caller.
A proposal only supplies text to sign. Recording requires a signed checkpoint
and authenticates the extended packet under the same pins. The verified
prefix and exact replacement supply the full verifier’s account result. -/
namespace SafeVote.Format2.Reissue
open Profile
open Lean (Json toJson)

def maxBytes (propose : Bool) : Nat :=
  12 + DefinitionWire.maxBytes + 2 * headerLimit + (if propose then 0 else Log.maxNoteBytes)

open PacketReader in
def parse (propose : Bool) : Reader (Bytes × Bytes × Bytes × Bytes) := do
  let prior ← frame DefinitionWire.maxBytes
  let body ← frame headerLimit
  let credential ← frame headerLimit
  let s ← get
  unless !body.isEmpty && !credential.isEmpty do throw "invalid-wire"
  unless (s.pos == s.input.size) == propose do throw "invalid-wire"
  unless s.input.size - s.pos ≤ Log.maxNoteBytes do throw "limits.exceeded"
  return (prior, body, credential, s.input.extract s.pos s.input.size)

variable {pin code : Digest} {x : AdmissionWire.Input} {raw credential : Bytes}
  {v : AdmissionReport.Checked .test pin code x false}

structure Candidate (v : AdmissionReport.Checked .test pin code x false)
    (raw credential : Bytes) where
  entry : LogEntry
  signed : RollAmendment.Checked 1 code v.timeline.start.checked.election.authorities.rowKeys
    ⟨v.timeline.checkpoint.checkpoint.size.toUInt64, entry, raw, credential⟩
  changed : signed.body.oldId ≠ signed.body.newId
  update : Audit.Updated v.final signed.change.handle
    (AmendedAccount.Replacement v.timeline.view.current.checked.election
      (v.timeline.checkpoint.checkpoint.size + 1) v.timeline.checkpoint.checkpoint.size signed.change)

private theorem single_change {ctx handle old new change}
    (chain : Roll.Chain ctx handle old [change] new) :
    change.oldId = old.id ∧ new.id = change.newId := by
  cases chain with
  | step valid tail =>
    cases tail
    exact ⟨valid.replaces.2, rfl⟩

/-- The replacement changes only the named account. Even voiding earlier
    votes leaves the revision counter intact. -/
theorem Candidate.transition (c : Candidate v raw credential) :
    c.signed.body.oldId = c.update.old.current.id ∧
    c.update.next.current.id = c.signed.body.newId ∧
    c.update.next.admission.ballots = c.update.old.admission.ballots ∧
    ∀ key, key ≠ c.signed.body.handle.val → c.update.table[key]? = v.final[key]? := by
  obtain ⟨old, current⟩ := single_change c.update.checked.2.1
  refine ⟨old, current, ?_, c.update.unchanged⟩
  have step := c.update.checked.2.2
  have one : Admission.run v.timeline.view.current.checked.election.policy.replacement
      c.update.old.admission [.replace c.signed.change.effect] = .ok c.update.next.admission := by
    rw [Admission.run, step]
    rfl
  simpa [Admission.revisions] using (Admission.sequence one).2

def validate (v : AdmissionReport.Checked .test pin code x false) (raw credential : Bytes) :
    Check (Candidate v raw credential) := do
  let entry ← RollAmendment.entryFor 1 code raw
  let rows := x.rows ++ [⟨LogEntry.codec.encode entry, some (raw, credential)⟩]
  let rules := x.rules
  require (Audit.fits ⟨rows, rules.ceremony, rules.note, rules.lock, rules.head, x.roll,
    x.ballots⟩) "limits.exceeded"
  let pos := v.timeline.checkpoint.checkpoint.size
  let signed ← RollAmendment.verify 1 code v.timeline.start.checked.election.authorities.rowKeys
    ⟨pos.toUInt64, entry, raw, credential⟩
  if changed : signed.body.oldId ≠ signed.body.newId then
    let update ← AmendedAccount.replace v.final v.timeline.view.current.checked.election
      (pos + 1) pos signed.change
    let _ ← RollPrefix.project rows
    return ⟨entry, signed, changed, update⟩
  else throw "amend.credential"

def extend (c : Candidate v raw credential) (note : Bytes) : AdmissionWire.Input :=
  let row := LogEntry.codec.encode c.entry
  { x with
    rules := { x.rules with note, entries := x.rules.entries ++ [row] }
    rows := x.rows ++ [⟨row, some (raw, credential)⟩] }

/-- The candidate carries the exact outputs of both checks. In particular,
    the replacement table is the one computed from this verified prefix. -/
private theorem validated {c : Candidate v raw credential}
    (ok : validate v raw credential = .ok c) :
    RollAmendment.verify 1 code v.timeline.start.checked.election.authorities.rowKeys
      ⟨v.timeline.checkpoint.checkpoint.size.toUInt64, c.entry, raw, credential⟩ = .ok c.signed ∧
    AmendedAccount.replace v.final v.timeline.view.current.checked.election
      (v.timeline.checkpoint.checkpoint.size + 1) v.timeline.checkpoint.checkpoint.size
      c.signed.change = .ok c.update := by
  unfold validate at ok
  iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, signed, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · obtain ⟨_, updated, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    cases Profile.Checked.pure_ok.mp ok
    exact ⟨signed, updated⟩
  · cases ok

/-- The earlier receipts are unchanged. Exactly one verified credential
    change is appended to the account scan, at the signed prefix size. -/
theorem validate_scan_append (c : Candidate v raw credential) (note : Bytes)
    (verified : AdmissionReport.verify .test pin code x = .ok v)
    (accepted : validate v raw credential = .ok c)
    {later : DefinitionTimeline.Result .test}
    (replayed : DefinitionTimeline.verifyRows .test pin code
      (extend c note).rules (extend c note).rows false = .ok later) :
    ∃ trace, AmendedScan.scan later v.index.table (extend c note).rules.entries
      x.ballots (v.changes ++ [c.signed.change]) = .ok ⟨(c.update.table, v.receipts), trace⟩ := by
  have earlier := DefinitionTimeline.verifyRows_pins v.replayed
  have position : x.rules.entries.length = v.timeline.checkpoint.checkpoint.size := by
    rw [← earlier.entries, List.length_map, earlier.length]
  have size : later.checkpoint.checkpoint.size = v.timeline.checkpoint.checkpoint.size + 1 := by
    rw [← (DefinitionTimeline.verifyRows_pins replayed).length]
    simp only [extend, List.length_append, List.length_singleton, earlier.length]
  have same := (DefinitionTimeline.reissue_same_rules v c.entry raw credential note replayed).1
  exact AmendedScan.scan_append_replacement same
    (Submission.append_cutoff (later := later) verified replayed)
    (AdmissionReport.verify_computed verified).scanned
    (DefinitionTimeline.reissue_decoded v c.entry raw credential note replayed)
    (RollAmendment.bind_ok c.signed.bound).2.1
    (DefinitionTimeline.verifyRows_current v.replayed).1 position size (validated accepted).2

def afterReplacement (c : Candidate v raw credential) (note : Bytes)
    (verified : AdmissionReport.verify .test pin code x = .ok v)
    (accepted : validate v raw credential = .ok c) :
    Recording.Replay pin code (extend c note) :=
  Recording.withTimeline v ⟨rfl, rfl, rfl, rfl, rfl, _, rfl, rfl⟩ fun later bounded checked =>
    have stable := DefinitionTimeline.reissue_same_rules v c.entry raw credential note checked
    AdmissionAppend.assemble v later (v.changes ++ [c.signed.change]) c.update.table v.receipts
      verified bounded checked stable.1.start stable.2.1
      (by
        rw [stable.2.2]
        exact RollAmendment.verifyAll_append (AdmissionReport.verify_computed verified).authenticated
          (validated accepted).1)
      (validate_scan_append c note verified accepted checked)

theorem confirm_eq_full (c : Candidate v raw credential) (note : Bytes)
    (verified : AdmissionReport.verify .test pin code x = .ok v)
    (accepted : validate v raw credential = .ok c) :
    Recording.confirm v (LogEntry.codec.encode c.entry) (extend c note) rfl
        (afterReplacement c note verified accepted) =
      Recording.confirm v (LogEntry.codec.encode c.entry) (extend c note) rfl :=
  Recording.confirm_eq_full _ _ _ _ _

theorem preserved {c : Candidate v raw credential} {note : Bytes}
    (recorded : Recording.Witnessed v (LogEntry.codec.encode c.entry) (extend c note))
    {y : AdmissionWire.Input} (read : AdmissionWire.read recorded.history = .ok y) :
    y.ballots = x.ballots ∧ y.roll = x.roll ∧
    y.rows = x.rows ++ [⟨LogEntry.codec.encode c.entry, some (raw, credential)⟩] ∧
    y.rules.entries = x.rules.entries ++ [LogEntry.codec.encode c.entry] := by
  have same := Except.ok.inj (read.symm.trans recorded.exactBytes)
  subst y
  exact ⟨rfl, rfl, rfl, rfl⟩

def check (mode : UInt32) (definition election input : Bytes) (propose : Bool) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  require (input.size ≤ maxBytes propose) "limits.exceeded"
  let ((prior, raw, credential, note), _) ← (parse propose).run {input, remaining := maxBytes propose}
  let x ← AdmissionWire.read prior
  let priorCheck ← Recording.certified (AdmissionReport.verify .test pin code x)
  let verified := priorCheck.val
  let candidate ← Recording.certified (validate verified raw credential)
  let c := candidate.val
  let entry := LogEntry.codec.encode c.entry
  -- Three new frames and one replacement position. Counts stay fixed-width.
  require (prior.size - x.rules.note.size + note.size + 16 + entry.size + raw.size +
    credential.size ≤ DefinitionWire.maxBytes) "limits.exceeded"
  let checkpoint := verified.timeline.checkpoint.checkpoint
  let (root, bytes, extra) ← if propose then do
      let text ← Submission.proposalFor x entry checkpoint
      pure (checkpoint.root, text, [])
    else do
      let recorded ← Recording.confirm verified entry (extend c note) rfl
        (afterReplacement c note priorCheck.property candidate.property)
      pure (recorded.replay.timeline.checkpoint.checkpoint.root, recorded.history,
        [("windowHead", recorded.windowHead)])
  let some encoded := String.fromUTF8? (Log.base64 bytes) | throw "invalid-wire"
  let hex := Hash.Sha256.Hex.encode
  let b := c.signed.body
  return (Json.mkObj (extra ++ [("check", toJson (if propose then "reissue-candidate" else "reissued")),
    ("position", toJson checkpoint.size), ("root", toJson (hex root)),
    ("handle", toJson (hex b.handle.val)), ("oldCredential", toJson (hex b.oldId.val)),
    ("newCredential", toJson (hex b.newId.val)), ("effect", toJson (RollAmendment.effectName b.effect)),
    (if propose then "checkpoint" else "history", toJson encoded)])).compress

/-- The proposal returned by the test registrar is capped at 1,024 bytes. -/
def reservedLimit : Nat := 1024

def maxReservedBytes : Nat := 4 + reservedLimit + maxBytes true

open PacketReader in
private def reservation : Reader (Bytes × Bytes × Bytes × Bytes) := do
  let reserved ← frame reservedLimit
  let (prior, body, key, _) ← parse true
  return (reserved, prior, body, key)

/-- Check the actual issuer and reviewer signatures against the authenticated
prefix, then compare their complete signing input with the reserved bytes. -/
def matchReserved (prior : Submission.Prior pin code) (raw key reserved : Bytes) : Check Unit := do
  let c ← validate prior.checked raw key
  require (RollAmendment.signingInput 1 code c.signed.body == reserved) "row.mismatch"

theorem matchReserved_ok {prior : Submission.Prior pin code} {raw key reserved : Bytes}
    (ok : matchReserved prior raw key reserved = .ok ()) :
    ∃ c : Candidate prior.checked raw key, validate prior.checked raw key = .ok c ∧
      RollAmendment.signingInput 1 code c.signed.body = reserved := by
  obtain ⟨candidate, checked, eq⟩ := Checked.bind_ok.mp ok
  exact ⟨candidate, checked, eq_of_beq (Checked.require_ok.mp eq)⟩

def checkReserved (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  require (input.size ≤ maxReservedBytes) "limits.exceeded"
  let ((reserved, history, body, key), _) ← reservation.run {input, remaining := maxReservedBytes}
  let prior ← Submission.checkPrior pin code history
  matchReserved prior body key reserved
  return (Json.mkObj [("check", toJson "matched")]).compress

end SafeVote.Format2.Reissue
