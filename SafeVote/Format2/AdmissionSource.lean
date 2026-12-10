import SafeVote.Format2.AccountScan

/-! # The admission check at an exact log position

An admission scan consumes evidence only for ballot-header entries. Recover
the original account and signature checks at an arbitrary such entry, even
when later rows change its credential or supersede that ballot. -/
namespace SafeVote.Format2.Audit
open Profile

variable {c : LockedLog.Config} {styles : List Definition.Style}
  {size i : Nat} {table final : Accounts c styles} {rows : List RollPrefix.Row}
  {items : List LockedLog.Earlier} {changes : List Roll.Change}

/-- Number of preceding ballot entries, independent of every other row type. -/
def headerIndex (rows : List RollPrefix.Row) (position : Nat) :=
  (LockedLog.publicHeaders ((rows.take position).map RollPrefix.Row.raw)).length

/-- The pre-step account supplies the credential. Only its immutable
    registration is taken forward to the final lookup. -/
def AdmittedAt (final : Accounts c styles) (entry : LogEntry) (item : LockedLog.Earlier) : Prop :=
  ∃ h old next, (final[h.handle.val]?).map Account.registration = some old.registration ∧
    old.registration.leaf.handle = h.handle ∧ Ballot work entry item h old next

theorem Steps.atHeader (t : Steps size table i rows items changes final)
    {position : Nat} {row : RollPrefix.Row} {entry : LogEntry} {item : LockedLog.Earlier}
    (atRow : rows[position]? = some row)
    (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
    (kind : entry.rowType.val = "ballot-header")
    (atItem : items[headerIndex rows position]? = some item) :
    AdmittedAt final entry item := by
  induction t generalizing position with
  | done => simp at atRow
  | @ballot before start first later ballot rest _ _ header h read u tail ih =>
    cases position with
    | zero =>
      cases Option.some.inj atRow
      cases Except.ok.inj (read.symm.trans decoded)
      cases Option.some.inj atItem
      refine ⟨h, u.old, u.next, ?_, u.named, u.checked⟩
      rw [tail.registration_eq, u.changed, Option.map_some, u.immutable]
    | succ n =>
      apply ih atRow
      have isHeader := (BallotHeader.bind_ok u.checked.1).2.1
      simpa [headerIndex, LockedLog.publicHeaders, read, isHeader] using atItem
  | amend read amendKind _ _ ih =>
    cases position with
    | zero =>
      cases Option.some.inj atRow
      cases Except.ok.inj (read.symm.trans decoded)
      simp [amendKind] at kind
    | succ n =>
      apply ih atRow
      simpa [headerIndex, LockedLog.publicHeaders, read, amendKind] using atItem
  | skip read other _ _ ih =>
    cases position with
    | zero =>
      cases Option.some.inj atRow
      cases Except.ok.inj (read.symm.trans decoded)
      exact (other kind).elim
    | succ n =>
      apply ih atRow
      simpa [headerIndex, LockedLog.publicHeaders, read, other] using atItem

end SafeVote.Format2.Audit
