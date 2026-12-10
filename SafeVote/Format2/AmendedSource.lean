import SafeVote.Format2.AmendedScan

/-! # Sources of amended admission receipts

An indexed receipt identifies a header in the original bytes and its own
evidence item. Definition changes advance the state, credential changes
advance the active key, and only ballots of this handle advance its revision.
The surviving references concern this ballot, before final ballot selection. -/

namespace SafeVote.Format2.AmendedScan
open Profile DefinitionTimeline

variable {mode : Definition.Mode} {c : LockedLog.Config} {styles : List Definition.Style}
  {r : Result mode} {table final : Audit.Accounts c styles} {pos i : Nat} {ids : List Digest}
  {rows : List Bytes} {items : List LockedLog.Earlier} {changes : List Roll.Change}
  {receipts : List Receipt} {b : Receipt} {entry : LogEntry} {item : LockedLog.Earlier}

/-- The actual update and part selection under the epoch at the receipt,
    with the reference to the original registration still in the table. -/
structure Source (c : LockedLog.Config) (styles : List Definition.Style)
    (r : Result mode) (final : Audit.Accounts c styles) (b : Receipt) (ids : List Digest) (entry : LogEntry)
    (item : LockedLog.Earlier) where
  epoch : Epoch mode
  active : r.epochAt? ids.length = some epoch
  before : Audit.Accounts c styles
  update : Audit.Updated before b.header.handle
    (AmendedAccount.Ballot epoch.checked.election ids entry item b.header)
  selected : DefinitionSelection.select r.view update.old.registration.leaf b.header = .ok b.retained
  tracker : b.tracker = entry.id
  registration : (final[b.header.handle.val]?).map Audit.Account.registration =
    some update.old.registration

theorem Source.bound (s : Source c styles r final b ids entry item) :
    entry.rowType.val = "ballot-header" ∧ entry.critical = true ∧ entry.version = c.version ∧
    item.header = BallotHeader.codec.encode b.header ∧ entry.bodyDigest.val = sha item.header ∧
    b.tracker.val = sha (BallotHeader.signingInput c.version c.history.code b.header) ∧
    entry.publicFields = b.header.publicFields ∧ b.header.state.toNat = ids.length ∧
    b.header.credentialId = s.update.old.current.id ∧
    b.header.revision.toNat = s.update.old.admission.ballots + 1 := by
  obtain ⟨critical, kind, version, _, body, digest, tracker, fields⟩ :=
    BallotHeader.bind_ok s.update.checked.1
  exact ⟨kind, critical, version, body, digest, s.tracker ▸ tracker, fields,
    s.update.checked.2.1, s.update.checked.credential, s.update.checked.revision⟩

theorem Source.retained (s : Source c styles r final b ids entry item) :
    b.retained.Sublist b.header.parts.val ∧
    ∃ style ∈ r.view.current.checked.election.styles, style.ballot.id = b.header.styleId ∧
      ∀ part, part ∈ b.retained ↔ part ∈ b.header.parts.val ∧
        part.1 ∈ r.view.current.checked.election.contests.map (fun contest => contest.shape.id) ∧
        part.1 ∈ style.ballot.contests.map ContestShape.id ∧
        part.1 ∉ DefinitionSelection.voided b.header.state.toNat r.view.changes := by
  obtain ⟨sub, _, _, styled, style, mem, eq, exactParts⟩ :=
    DefinitionSelection.select_ok s.selected
  exact ⟨sub, style, mem, eq.trans styled.symm, exactParts⟩

private theorem Trace.located (t : Trace r table pos ids rows items changes final receipts)
    (hit : receipts[i]? = some b) :
    ∃ j entry item, b.position = pos + j ∧ rows[j]? = some (LogEntry.codec.encode entry) ∧
      items[i]? = some item ∧ (LockedLog.publicHeaders (rows.take j)).length = i ∧
      Nonempty (Source c styles r final b (ids ++ amendmentIds (rows.take j)) entry item) := by
  induction t generalizing i with
  | done => simp at hit
  | ballot decoded active u selected tail ih =>
    have kind := (BallotHeader.bind_ok u.checked.1).2.1
    cases i with
    | zero =>
      cases Option.some.inj hit
      refine ⟨0, _, _, rfl, congrArg some (LogEntry.decode_ok decoded).1, rfl, rfl, ?_⟩
      rw [List.take_zero, show amendmentIds [] = [] from rfl, List.append_nil]
      refine ⟨⟨_, active, _, u, selected, rfl, ?_⟩⟩
      rw [tail.registration_eq, u.registration_eq, u.found]
      rfl
    | succ i =>
      obtain ⟨j, e, item, atPos, raw, atItem, count, source⟩ := ih (i := i) hit
      refine ⟨j+1, e, item, by omega, raw, atItem, ?_, ?_⟩
      · simpa [LockedLog.publicHeaders, decoded, kind] using congrArg Nat.succ count
      · simpa [amendmentIds, decoded, kind] using source
  | replace decoded kind _ _ _ ih =>
    obtain ⟨j, e, item, atPos, raw, atItem, count, source⟩ := ih hit
    refine ⟨j+1, e, item, by omega, raw, atItem, ?_, ?_⟩
    · simpa [LockedLog.publicHeaders, decoded, kind] using count
    · simpa [amendmentIds, decoded, kind] using source
  | amend decoded kind _ ih =>
    obtain ⟨j, e, item, atPos, raw, atItem, count, source⟩ := ih hit
    refine ⟨j+1, e, item, by omega, raw, atItem, ?_, ?_⟩
    · simpa [LockedLog.publicHeaders, decoded, kind] using count
    · simpa [amendmentIds, decoded, kind] using source
  | skip decoded other _ fixed _ ih =>
    obtain ⟨j, e, item, atPos, raw, atItem, count, source⟩ := ih hit
    refine ⟨j+1, e, item, by omega, raw, atItem, ?_, ?_⟩
    · simpa [LockedLog.publicHeaders, decoded, other] using count
    · simpa [amendmentIds, decoded, fixed] using source

/-- The receipt index counts preceding headers. Its position counts every
    log entry. The ballot state counts only preceding definition changes. -/
theorem Trace.source (t : Trace r table 0 [] rows items changes final receipts)
    (hit : receipts[i]? = some b) :
    ∃ entry item, rows[b.position]? = some (LogEntry.codec.encode entry) ∧
      items[i]? = some item ∧ (LockedLog.publicHeaders (rows.take b.position)).length = i ∧
      Nonempty (Source c styles r final b (amendmentIds (rows.take b.position)) entry item) := by
  obtain ⟨j, e, item, atPos, raw, atItem, count, source⟩ := t.located hit
  rw [Nat.zero_add] at atPos
  rw [atPos]
  exact ⟨e, item, raw, atItem, count, source⟩

/-- Last credential issued to this handle strictly before the receipt,
    starting at the input account. Later changes never affect this lookup. -/
def activeId (b : Receipt) (initial : Digest) (changes : List Roll.Change) : Digest :=
  changes.foldl (fun id change =>
    if change.handle = b.header.handle ∧ change.position.toNat < b.position
    then change.newId else id) initial

private theorem Trace.before (t : Trace r table pos ids rows items changes final receipts)
    (early : b.position ≤ pos) (initial : Digest) : activeId b initial changes = initial := by
  induction t with
  | done => rfl
  | ballot _ _ _ _ _ ih | skip _ _ _ _ _ ih | amend _ _ _ ih => exact ih (by omega)
  | replace _ _ _ u _ ih =>
    have here := u.checked.1
    rw [activeId, List.foldl_cons, ite_eq_right (by omega)]
    exact ih (by omega)

private theorem replacement_step {policy : Admission.Policy} {a b : Admission.State}
    {effect : Roll.Effect} (ok : Admission.step policy a (.replace effect) = .ok b) :
    b.ballots = a.ballots := by
  cases effect <;> simp only [Admission.step] at ok
  · cases ok; rfl
  · split at ok <;> cases ok; rfl

private theorem ballot_step {policy : Admission.Policy} {a b : Admission.State}
    {revision : UInt64} (ok : Admission.step policy a (.ballot revision) = .ok b) :
    b.ballots = a.ballots + 1 := by
  simp only [Admission.step] at ok
  split at ok
  · cases ok
  next rev =>
    split at ok
    · cases ok; exact Decidable.not_not.mp rev
    · cases ok

private theorem changed_id {ctx : Roll.Context} {handle : Digest} {old next : Roll.Current}
    {change : Roll.Change} (chain : Roll.Chain ctx handle old [change] next) :
    next.id = change.newId := by
  cases chain with
  | step _ tail => cases tail; rfl

/-- The input account fixes the initial credential and ballot count.
    Interleaved ballots on other handles cannot advance this revision.
    Neither replacement effect resets the count. -/
theorem Trace.accountAt (t : Trace r table pos ids rows items changes final receipts)
    (hit : receipts[i]? = some b) :
    ∃ original, table[b.header.handle.val]? = some original ∧
      b.header.credentialId = activeId b original.current.id changes ∧
      b.header.revision.toNat = original.admission.ballots +
        ((receipts.take i).filter (fun other => other.header.handle == b.header.handle)).length + 1 := by
  induction t generalizing i with
  | done => simp at hit
  | @ballot _ _ _ _ _ _ _ _ _ _ _ h _ _ _ _ u _ tail ih =>
    cases i with
    | zero =>
      cases Option.some.inj hit
      refine ⟨u.old, u.found, ?_, u.checked.revision⟩
      rw [tail.before (by simp)]
      exact u.checked.credential
    | succ i =>
      obtain ⟨original, found, key, rev⟩ := ih (i := i) hit
      by_cases same : b.header.handle = h.handle
      · rw [same, u.changed] at found
        cases Option.some.inj found
        rw [u.checked.2.2.1] at key
        refine ⟨u.old, same.symm ▸ u.found, key, ?_⟩
        rw [ballot_step u.checked.2.2.2.2] at rev
        simpa [same, Nat.add_assoc, Nat.add_comm, Nat.add_left_comm] using rev
      · rw [u.unchanged _ (fun eq => same (Subtype.ext eq))] at found
        refine ⟨original, found, key, ?_⟩
        simpa only [List.take_succ_cons, List.filter_cons, beq_iff_eq,
          ite_eq_right (Ne.symm same)] using rev
  | @replace _ n _ _ _ _ change _ _ _ _ _ _ _ _ u tail ih =>
    obtain ⟨original, found, key, rev⟩ := ih hit
    obtain ⟨j, _, _, atPos, _⟩ := tail.located hit
    have earlier : change.position.toNat < b.position := by rw [u.checked.1]; omega
    by_cases same : b.header.handle = change.handle
    · rw [same, u.changed] at found
      cases Option.some.inj found
      rw [changed_id u.checked.2.1] at key
      rw [replacement_step u.checked.2.2] at rev
      refine ⟨u.old, same.symm ▸ u.found, ?_, rev⟩
      rw [activeId, List.foldl_cons, ite_eq_left ⟨same.symm, earlier⟩]
      exact key
    · rw [u.unchanged _ (fun eq => same (Subtype.ext eq))] at found
      refine ⟨original, found, ?_, rev⟩
      rw [activeId, List.foldl_cons, ite_eq_right (fun h => same h.1.symm)]
      exact key
  | amend _ _ _ ih | skip _ _ _ _ _ ih => exact ih hit

end SafeVote.Format2.AmendedScan
