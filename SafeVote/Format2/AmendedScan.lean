import SafeVote.Format2.AmendedAccount
import SafeVote.Format2.AdmissionWire
import SafeVote.Format2.DefinitionSelection

/-! # Indexed replay across definition and credential changes

The full timeline was authenticated first. This pass routes each header
and signed credential change to exactly one account, advancing the rules
only at definition rows. No ballot chooses its own version of the rules. -/
namespace SafeVote.Format2.AmendedScan
open Profile DefinitionTimeline

structure Receipt where
  position : Nat
  tracker : Digest
  header : BallotHeader
  retained : List (Cbor.Token × Digest)

variable {mode : Definition.Mode} {c : LockedLog.Config} {styles : List Definition.Style}

inductive Trace (r : Result mode) : Audit.Accounts c styles → Nat → List Digest →
    List Bytes → List LockedLog.Earlier → List Roll.Change →
    Audit.Accounts c styles → List Receipt → Prop where
  | done {table pos ids} (all : ids = r.view.ids) :
      Trace r table pos ids [] [] [] table []
  | ballot {table pos ids raw rest item items changes final receipts entry h epoch kept}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
      (active : r.epochAt? ids.length = some epoch)
      (u : Audit.Updated table h.handle
        (AmendedAccount.Ballot epoch.checked.election ids entry item h))
      (selected : DefinitionSelection.select r.view u.old.registration.leaf h = .ok kept)
      (tail : Trace r u.table (pos + 1) ids rest items changes final receipts) :
      Trace r table pos ids (raw :: rest) (item :: items) changes final
        (⟨pos,entry.id,h,kept⟩ :: receipts)
  | replace {table pos ids raw rest items change changes final receipts entry epoch}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
      (kind : entry.rowType.val = "roll-amend")
      (active : r.epochAt? ids.length = some epoch)
      (u : Audit.Updated table change.handle
        (AmendedAccount.Replacement epoch.checked.election r.checkpoint.checkpoint.size pos change))
      (tail : Trace r u.table (pos + 1) ids rest items changes final receipts) :
      Trace r table pos ids (raw :: rest) items (change :: changes) final receipts
  | amend {table pos ids raw rest items changes final receipts entry}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
      (kind : entry.rowType.val = "definition-amend")
      (tail : Trace r table (pos + 1) (ids ++ [entry.id]) rest items changes final receipts) :
      Trace r table pos ids (raw :: rest) items changes final receipts
  | skip {table pos ids raw rest items changes final receipts entry}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
      (other : entry.rowType.val ≠ "ballot-header")
      (unrelated : entry.rowType.val ≠ "roll-amend")
      (fixed : entry.rowType.val ≠ "definition-amend")
      (tail : Trace r table (pos + 1) ids rest items changes final receipts) :
      Trace r table pos ids (raw :: rest) items changes final receipts

private def walk (r : Result mode) (goal : Audit.Accounts c styles → List Receipt → Prop)
    (code : Digest) (pin : code = c.history.code)
    (table : Audit.Accounts c styles) (pos : Nat) (ids : List Digest)
    (rows : List Bytes) (items : List LockedLog.Earlier) (changes : List Roll.Change)
    (acc : List Receipt)
    (extend : ∀ final reports, Trace r table pos ids rows items changes final reports →
      goal final (acc.reverse ++ reports)) :
    Check { out : Audit.Accounts c styles × List Receipt // goal out.1 out.2 } :=
  match rows with
  | [] => match items, changes with
    | [], [] =>
      if all : ids = r.view.ids then
        .ok ⟨(table, acc.reverse), by simpa using extend _ _ (.done all)⟩
      else .error "amend.chain"
    | _ :: _, _ => .error "encoding.shape"
    | [], _ :: _ => .error "amend.credential"
  | raw :: rest =>
    match decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw with
    | .error e => .error e
    | .ok entry =>
      if kind : entry.rowType.val = "ballot-header" then
        match items with
        | [] => .error "row.missing"
        | item :: later =>
          match active : r.epochAt? ids.length with
          | none => .error "amend.chain"
          | some epoch =>
            match bound : BallotHeader.bind c.version code entry item.header with
            | .error e => .error e
            | .ok h =>
              match AmendedAccount.ballot table epoch.checked.election ids entry item h (pin ▸ bound) with
              | .error e => .error e
              | .ok u =>
                match selected : DefinitionSelection.select r.view u.old.registration.leaf h with
                | .error e => .error e
                | .ok kept =>
                  walk r goal code pin u.table (pos+1) ids rest later changes
                    (⟨pos,entry.id,h,kept⟩ :: acc) fun final reports t => by
                      rw [List.reverse_cons, List.append_assoc, List.singleton_append]
                      exact extend _ _ (.ballot decoded active u selected t)
      else if roll : entry.rowType.val = "roll-amend" then
        match changes with
        | [] => .error "amend.credential"
        | change :: later =>
          match active : r.epochAt? ids.length with
          | none => .error "amend.chain"
          | some epoch =>
            match AmendedAccount.replace table epoch.checked.election r.checkpoint.checkpoint.size pos change with
            | .error e => .error e
            | .ok u => walk r goal code pin u.table (pos+1) ids rest items later acc
                fun _ _ t => extend _ _ (.replace decoded roll active u t)
      else if amend : entry.rowType.val = "definition-amend" then
        walk r goal code pin table (pos+1) (ids ++ [entry.id]) rest items changes acc
          fun _ _ t => extend _ _ (.amend decoded amend t)
      else walk r goal code pin table (pos+1) ids rest items changes acc
        fun _ _ t => extend _ _ (.skip decoded kind roll amend t)

def scan (r : Result mode) (table : Audit.Accounts c styles) (rows : List Bytes)
    (items : List LockedLog.Earlier) (changes : List Roll.Change) :
    Check { out : Audit.Accounts c styles × List Receipt //
      Trace r table 0 [] rows items changes out.1 out.2 } :=
  walk r (Trace r table 0 [] rows items changes) c.history.code rfl table 0 [] rows items
    changes [] fun _ _ t => t


variable {r : Result mode} {table final : Audit.Accounts c styles} {pos : Nat}
    {ids : List Digest} {rows : List Bytes} {items : List LockedLog.Earlier}
    {changes : List Roll.Change} {reports : List Receipt}

/-- The audit emits all and only the signed trackers in source order,
    with no truncated, reordered or duplicated evidence streams. -/
theorem Trace.consumed (t : Trace r table pos ids rows items changes final reports) :
    reports.map Receipt.tracker = (LockedLog.publicHeaders rows).map LogEntry.id ∧
    items.map (fun b => sha b.header) =
      (LockedLog.publicHeaders rows).map (fun e => e.bodyDigest.val) ∧
    reports.length = items.length ∧
    changes.map (fun ch => ch.position.toNat) = RollPrefix.amendmentPositions rows pos ∧
    r.view.ids = ids ++ amendmentIds rows := by
  induction t with
  | done all => simp [LockedLog.publicHeaders, RollPrefix.amendmentPositions, amendmentIds, all]
  | ballot decoded _ u _ _ ih =>
    obtain ⟨tr, hd, len, positions, seq⟩ := ih
    have ok := BallotHeader.bind_ok u.checked.1
    simp [tr, hd, len, positions, seq, RollPrefix.amendmentPositions, LockedLog.publicHeaders,
      amendmentIds, decoded, ok.2.1, ok.2.2.2.2.2.1]
  | replace decoded kind _ u _ ih =>
    obtain ⟨tr, hd, len, positions, seq⟩ := ih
    simp [tr, hd, len, positions, seq, RollPrefix.amendmentPositions, LockedLog.publicHeaders,
      amendmentIds, decoded, kind, u.checked.1]
  | amend decoded kind _ ih =>
    obtain ⟨tr, hd, len, positions, seq⟩ := ih
    simp [tr, hd, len, positions, seq, RollPrefix.amendmentPositions, LockedLog.publicHeaders,
      amendmentIds, decoded, kind]
  | skip decoded other unrelated fixed _ ih =>
    obtain ⟨tr, hd, len, positions, seq⟩ := ih
    simp [tr, hd, len, positions, seq, RollPrefix.amendmentPositions, LockedLog.publicHeaders,
      amendmentIds, decoded, other, unrelated, fixed]

/-- Every lookup still returns the registration at lock, even after
    credential replacements, amendments and intervening ballots. -/
theorem Trace.registration_eq (t : Trace r table pos ids rows items changes final reports)
    (tag : Bytes) :
    (final[tag]?).map Audit.Account.registration = (table[tag]?).map Audit.Account.registration := by
  induction t with
  | done => rfl
  | ballot _ _ u _ _ ih | replace _ _ _ u _ ih => exact ih.trans (u.registration_eq tag)
  | amend _ _ _ ih | skip _ _ _ _ _ ih => exact ih

/-- Replaying a checked singleton change under a larger cutoff computes
    the same credential state. The new cutoff must fit before conversion. -/
private theorem replay_later {old : Audit.Account c styles}
    {policy : SignedBallot.Policy} {replacement : Admission.Policy}
    {size later : Nat} {change : Roll.Change} {state : Roll.Current}
    (grows : size ≤ later) (small : later < 2^64)
    (chain : Roll.Chain (Audit.replacementContext old policy replacement size)
      old.registration.leaf.handle old.current [change] state) :
    ∃ valid, Roll.replay (Audit.replacementContext old policy replacement later)
      old.registration.leaf.handle old.current [change] = .ok ⟨state, valid⟩ := by
  cases chain with
  | step h done =>
    cases done
    have cutoff : size.toUInt64 ≤ later.toUInt64 := by
      rw [UInt64.le_iff_toNat_le, Nat.toUInt64_eq, Nat.toUInt64_eq,
        UInt64.toNat_ofNat', UInt64.toNat_ofNat', Nat.mod_eq_of_lt small,
        Nat.mod_eq_of_lt (Nat.lt_of_le_of_lt grows small)]
      exact grows
    have valid : Roll.ValidChange (Audit.replacementContext old policy replacement later)
        old.registration.leaf.handle old.current change :=
      ⟨⟨h.ordered.1, UInt64.lt_of_lt_of_le h.ordered.2 cutoff⟩, h.replaces, h.permitted,
        h.authorized⟩
    exact ⟨.step valid (.done _), Roll.Chain.replay_single _⟩

/-- Extending a checkpoint changes the cutoff checked by earlier
    replacements, but does not alter their account-table updates. -/
theorem replace_later {current : Definition.Election} {size later : Nat} {change : Roll.Change}
    {u : Audit.Updated table change.handle (AmendedAccount.Replacement current size pos change)}
    (grows : size ≤ later) (small : later < 2^64)
    (accepted : AmendedAccount.replace table current size pos change = .ok u) :
    ∃ w, AmendedAccount.replace table current later pos change = .ok w ∧ w.table = u.table := by
  unfold AmendedAccount.replace Audit.replaceWith at accepted ⊢
  obtain ⟨_, _, accepted⟩ := Profile.Checked.bind_ok.mp accepted
  split at accepted
  · rename_i atIndex
    split at accepted
    · cases accepted
    split at accepted
    · rename_i named
      obtain ⟨chain, _, accepted⟩ := Profile.Checked.bind_ok.mp accepted
      split at accepted
      · cases accepted
      cases Profile.Checked.pure_ok.mp accepted
      obtain ⟨valid, replayed⟩ := replay_later grows small chain.property
      rw [dite_eq_left atIndex, dite_eq_left named, replayed, decide_eq_true small]
      exact ⟨_, rfl, rfl⟩
    · cases accepted
  · cases accepted

private theorem walk_done {goal : Audit.Accounts c styles → List Receipt → Prop}
    {acc : List Receipt}
    (ext : ∀ f rs, Trace r table pos ids [] [] [] f rs → goal f (acc.reverse ++ rs)) :
    (walk r goal c.history.code rfl table pos ids [] [] [] acc ext).map Subtype.val =
      if ids = r.view.ids then .ok (table, acc.reverse) else .error "amend.chain" := by
  change Except.map Subtype.val (if all : ids = r.view.ids then
      Except.ok (⟨(table, acc.reverse), by simpa using ext _ _ (.done all)⟩ :
        {out : Audit.Accounts c styles × List Receipt // goal out.1 out.2})
    else .error "amend.chain") = _
  split <;> rfl

/- Once the original scanner reaches its end, only the new row remains.
   Its check must work for any receipt accumulator and continuation. -/
private def LastRow (later : Result mode) (final : Audit.Accounts c styles)
    (atPos : Nat) (ids : List Digest) (raw : Bytes) (bodies : List LockedLog.Earlier)
    (extra : List Roll.Change) (out : Audit.Accounts c styles) (added : List Receipt) : Prop :=
  ∀ (goal : Audit.Accounts c styles → List Receipt → Prop) (acc : List Receipt)
    (more : ∀ f rs, Trace later final atPos ids [raw] bodies extra f rs →
      goal f (acc.reverse ++ rs)),
    (walk later goal c.history.code rfl final atPos ids [raw] bodies extra acc more).map
      Subtype.val = .ok (out, acc.reverse ++ added)

/- The two independently checked timelines can differ in headers and
   checkpoint. Earlier roll changes are checked against a weakly larger,
   representable cutoff. Replay the common prefix before the new row. -/
private theorem walk_append {later : Result mode}
    (epochs : ∀ i, later.epochAt? i = r.epochAt? i)
    (selection : ∀ l h, DefinitionSelection.select later.view l h =
      DefinitionSelection.select r.view l h)
    (cutoff : changes ≠ [] → r.checkpoint.checkpoint.size ≤ later.checkpoint.checkpoint.size ∧
      later.checkpoint.checkpoint.size < 2^64)
    {raw : Bytes} {bodies : List LockedLog.Earlier} {extra : List Roll.Change}
    {out : Audit.Accounts c styles} {added : List Receipt}
    (finish : LastRow later final (pos + rows.length) r.view.ids raw bodies extra out added)
    {goal next : Audit.Accounts c styles → List Receipt → Prop}
    {acc : List Receipt}
    {ext : ∀ f rs, Trace r table pos ids rows items changes f rs → goal f (acc.reverse ++ rs)}
    (checked : (walk r goal c.history.code rfl table pos ids rows items changes acc ext).map
      Subtype.val = .ok (final, reports))
    (more : ∀ f rs, Trace later table pos ids (rows ++ [raw]) (items ++ bodies)
      (changes ++ extra) f rs → next f (acc.reverse ++ rs)) :
    (walk later next c.history.code rfl table pos ids (rows ++ [raw]) (items ++ bodies)
      (changes ++ extra) acc more).map Subtype.val = .ok (out, reports ++ added) := by
  induction rows generalizing table pos ids items changes acc with
  | nil =>
    have empty : changes = [] := by
      cases changes
      · rfl
      · cases items <;> cases checked
    subst changes
    cases items with
    | cons => cases checked
    | nil =>
      rw [walk_done] at checked
      split at checked
      · rename_i all
        subst ids
        cases checked
        simp only [List.length_nil, Nat.add_zero] at finish
        exact finish _ acc more
      · cases checked
  | cons first rest ih =>
    conv at checked => lhs; arg 2; whnf
    conv => lhs; arg 2; whnf
    rw [List.length_cons, Nat.add_comm rest.length, ← Nat.add_assoc] at finish
    split at checked
    · cases checked
    · rename_i e read
      split at checked
      · rename_i ballot
        simp only [ballot, dite_true]
        cases items with
        | nil => cases checked
        | cons body tail =>
          dsimp only at checked
          simp only [List.cons_append]
          split at checked
          · cases checked
          · rename_i current here
            have now := (epochs _).trans here
            split
            · rename_i bad
              cases now.symm.trans bad
            rename_i current' found
            cases Option.some.inj (now.symm.trans found)
            split at checked
            · cases checked
            · split at checked
              · cases checked
              · split at checked
                · cases checked
                · rename_i ks sel
                  have retained := (selection _ _).trans sel
                  split
                  · rename_i _ bad
                    cases retained.symm.trans bad
                  rename_i ks' result
                  cases Except.ok.inj (retained.symm.trans result)
                  exact ih cutoff finish checked _
      · rename_i other
        simp only [other, dite_false]
        split at checked
        · rename_i roll
          simp only [roll, dite_true]
          cases changes with
          | nil => cases checked
          | cons change tail =>
            dsimp only at checked
            simp only [List.cons_append]
            split at checked
            · cases checked
            · rename_i current here
              have now := (epochs _).trans here
              split
              · rename_i bad
                cases now.symm.trans bad
              rename_i current' found
              cases Option.some.inj (now.symm.trans found)
              split at checked
              · cases checked
              · rename_i before applied
                have bounds := cutoff (by simp)
                obtain ⟨after, accepted, eq⟩ := replace_later bounds.1 bounds.2 applied
                split
                · rename_i _ bad
                  cases accepted.symm.trans bad
                rename_i after' found
                cases Except.ok.inj (accepted.symm.trans found)
                cases before
                cases after
                cases eq
                exact ih (fun _ => bounds) finish checked _
        · rename_i ordinary
          simp only [ordinary, dite_false]
          split at checked
          · rename_i amend
            simp only [amend, dite_true]
            exact ih cutoff finish checked _
          · rename_i skip
            simp only [skip, dite_false]
            exact ih cutoff finish checked _

/-- Only the timeline fields used to check earlier ballots and the new
    candidate must agree. In particular, the signed checkpoints and lists
    of ballot headers may differ. -/
structure SameRules (r later : Result mode) : Prop where
  start : later.start = r.start
  current : later.view.current = r.view.current
  ids : later.view.ids = r.view.ids
  successors : later.view.successors = r.view.successors
  changes : later.view.changes = r.view.changes

private theorem SameRules.epochs {later : Result mode} (same : SameRules r later) (i : Nat) :
    later.epochAt? i = r.epochAt? i := by
  rw [Result.epochAt?, Result.epochAt?, same.start, same.successors]

private theorem SameRules.selection {later : Result mode} (same : SameRules r later)
    (l : Roll.Leaf) (h : BallotHeader) :
    DefinitionSelection.select later.view l h = DefinitionSelection.select r.view l h := by
  unfold DefinitionSelection.select
  rw [same.ids, same.current, same.changes]

private theorem scan_append {later : Result mode} (same : SameRules r later)
    (cutoff : changes ≠ [] → r.checkpoint.checkpoint.size ≤ later.checkpoint.checkpoint.size ∧
      later.checkpoint.checkpoint.size < 2^64)
    {prior : Trace r table 0 [] rows items changes final reports}
    (scanned : scan r table rows items changes = .ok ⟨(final, reports), prior⟩)
    {raw : Bytes} {bodies : List LockedLog.Earlier} {extra : List Roll.Change}
    {out : Audit.Accounts c styles} {added : List Receipt}
    (finish : LastRow later final rows.length r.view.ids raw bodies extra out added) :
    ∃ trace, scan later table (rows ++ [raw]) (items ++ bodies) (changes ++ extra) =
      .ok ⟨(out, reports ++ added), trace⟩ := by
  have checked := congrArg (Except.map Subtype.val) scanned
  have done : (scan later table (rows ++ [raw]) (items ++ bodies) (changes ++ extra)).map
      Subtype.val = .ok (out, reports ++ added) := by
    have last : LastRow later final (0 + rows.length) r.view.ids raw bodies extra out added := by
      rwa [Nat.zero_add]
    exact walk_append (next := Trace later table 0 [] (rows ++ [raw]) (items ++ bodies)
      (changes ++ extra)) same.epochs same.selection cutoff last checked (fun _ _ t => t)
  cases h : scan later table (rows ++ [raw]) (items ++ bodies) (changes ++ extra) with
  | error => rw [h] at done; cases done
  | ok result =>
    rw [h] at done
    obtain ⟨out, trace⟩ := result
    cases Except.ok.inj done
    exact ⟨trace, rfl⟩

/-- A ballot can extend a history containing replacements. The cutoff
    bound is only needed for the credential replacements that use it.
    The caller separately authenticates the new timeline and checkpoint. -/
theorem scan_append_ballot_with_replacements {later : Result mode} (same : SameRules r later)
    (cutoff : changes ≠ [] → r.checkpoint.checkpoint.size ≤ later.checkpoint.checkpoint.size ∧
      later.checkpoint.checkpoint.size < 2^64)
    {prior : Trace r table 0 [] rows items changes final reports}
    (scanned : scan r table rows items changes = .ok ⟨(final, reports), prior⟩)
    {raw : Bytes} {entry : LogEntry} {item : LockedLog.Earlier}
    {header : BallotHeader} {kept : List (Cbor.Token × Digest)}
    (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
    (active : r.epochAt? r.view.ids.length = some r.view.current)
    {u : Audit.Updated final header.handle
      (AmendedAccount.Ballot r.view.current.checked.election r.view.ids entry item header)}
    (updated : AmendedAccount.ballot final r.view.current.checked.election r.view.ids
      entry item header u.checked.1 = .ok u)
    (selected : DefinitionSelection.select r.view u.old.registration.leaf header = .ok kept) :
    ∃ trace, scan later table (rows ++ [raw]) (items ++ [item]) changes =
      .ok ⟨(u.table, reports ++ [⟨rows.length, entry.id, header, kept⟩]), trace⟩ := by
  rw [← List.append_nil changes]
  apply scan_append same cutoff scanned
  intro goal acc more
  have kind := (BallotHeader.bind_ok u.checked.1).2.1
  conv => lhs; arg 2; whnf
  split
  · rename_i _ bad
    cases decoded.symm.trans bad
  rename_i found read
  cases Except.ok.inj (decoded.symm.trans read)
  simp only [kind, dite_true]
  have now := (same.epochs _).trans active
  split
  · rename_i bad
    cases now.symm.trans bad
  rename_i current found
  cases Option.some.inj (now.symm.trans found)
  split
  · rename_i _ bad
    cases u.checked.1.symm.trans bad
  rename_i h bound
  cases Except.ok.inj (u.checked.1.symm.trans bound)
  split
  · rename_i _ bad
    cases updated.symm.trans bad
  rename_i x accepted
  cases Except.ok.inj (updated.symm.trans accepted)
  have retained := (same.selection _ _).trans selected
  split
  · rename_i _ bad
    cases retained.symm.trans bad
  rename_i ks result
  cases Except.ok.inj (retained.symm.trans result)
  rw [walk_done, ite_eq_left same.ids.symm, List.reverse_cons]

/-- A checked roll amendment updates exactly its account and appends no
    receipt. The updated cutoff and log position come from the separately
    authenticated timelines. All prior replacements remain in order. -/
theorem scan_append_replacement {later : Result mode} (same : SameRules r later)
    (cutoff : r.checkpoint.checkpoint.size ≤ later.checkpoint.checkpoint.size ∧
      later.checkpoint.checkpoint.size < 2^64)
    {prior : Trace r table 0 [] rows items changes final reports}
    (scanned : scan r table rows items changes = .ok ⟨(final, reports), prior⟩)
    {raw : Bytes} {entry : LogEntry} {change : Roll.Change} {bound : Nat}
    (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
    (kind : entry.rowType.val = "roll-amend")
    (active : r.epochAt? r.view.ids.length = some r.view.current)
    (position : rows.length = pos) (size : later.checkpoint.checkpoint.size = bound)
    {u : Audit.Updated final change.handle
      (AmendedAccount.Replacement r.view.current.checked.election bound pos change)}
    (updated : AmendedAccount.replace final r.view.current.checked.election bound pos change =
      .ok u) :
    ∃ trace, scan later table (rows ++ [raw]) items (changes ++ [change]) =
      .ok ⟨(u.table, reports), trace⟩ := by
  subst bound pos
  rw [← List.append_nil items, ← List.append_nil reports]
  apply scan_append same (fun _ => cutoff) scanned
  intro goal acc more
  conv => lhs; arg 2; whnf
  split
  · rename_i _ bad
    cases decoded.symm.trans bad
  rename_i found read
  cases Except.ok.inj (decoded.symm.trans read)
  have other : entry.rowType.val ≠ "ballot-header" := by rw [kind]; decide
  rw [dite_eq_right other, dite_eq_left kind]
  dsimp only
  have now := (same.epochs _).trans active
  split
  · rename_i bad
    cases now.symm.trans bad
  rename_i current found
  cases Option.some.inj (now.symm.trans found)
  split
  · rename_i _ bad
    cases updated.symm.trans bad
  rename_i x accepted
  cases Except.ok.inj (updated.symm.trans accepted)
  rw [walk_done, ite_eq_left same.ids.symm, List.append_nil]

/-- Exact successful scan of a one-ballot extension with no prior roll
    changes. Definition amendments are allowed. This theorem concerns the
    account scan only. The caller must authenticate the new timeline,
    including the note, checkpoint root, row projection and duplicate IDs. -/
theorem scan_append_ballot {later : Result mode} (same : SameRules r later)
    {prior : Trace r table 0 [] rows items [] final reports}
    (scanned : scan r table rows items [] = .ok ⟨(final, reports), prior⟩)
    {raw : Bytes} {entry : LogEntry} {item : LockedLog.Earlier}
    {header : BallotHeader} {kept : List (Cbor.Token × Digest)}
    (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
    (active : r.epochAt? r.view.ids.length = some r.view.current)
    {u : Audit.Updated final header.handle
      (AmendedAccount.Ballot r.view.current.checked.election r.view.ids entry item header)}
    (updated : AmendedAccount.ballot final r.view.current.checked.election r.view.ids
      entry item header u.checked.1 = .ok u)
    (selected : DefinitionSelection.select r.view u.old.registration.leaf header = .ok kept) :
    ∃ trace, scan later table (rows ++ [raw]) (items ++ [item]) [] =
      .ok ⟨(u.table, reports ++ [⟨rows.length, entry.id, header, kept⟩]), trace⟩ :=
  scan_append_ballot_with_replacements same (fun ne => (ne rfl).elim)
    scanned decoded active updated selected

end SafeVote.Format2.AmendedScan
