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

end SafeVote.Format2.AmendedScan
