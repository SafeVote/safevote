import SafeVote.Format2.RollAmendment
import SafeVote.Format2.LogRow
import SafeVote.Log.Quorum

/-! # A witnessed prefix for credential succession

Check a complete snapshot ending immediately before the proposed ballot.
Select roll amendments by the committed row type, never by an unverified
public handle. Authenticate every such body before selecting the handle.
Other row types still need their own record checks. -/

namespace SafeVote.Format2.RollPrefix
open Profile Cbor

structure Row where
  raw : Bytes
  replacement : Option (Bytes × Bytes)

/-- The entire input is consumed in order. The only constructor for a
    roll amendment emits exactly its decoded entry and both supplied byte
    strings, at the current position. No other row may carry a payload. -/
inductive Projection : Nat → List Row → List RollAmendment.Evidence → Prop where
  | nil {i} : Projection i [] []
  | amend {i row entry body credential rows es}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
      (kind : entry.rowType.val = "roll-amend")
      (attached : row.replacement = some (body, credential))
      (fits : i < 2^64) (rest : Projection (i + 1) rows es) :
      Projection i (row :: rows) (⟨i.toUInt64, entry, body, credential⟩ :: es)
  | other {i row entry rows es}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
      (kind : entry.rowType.val ≠ "roll-amend")
      (empty : row.replacement = none) (rest : Projection (i + 1) rows es) :
      Projection i (row :: rows) es

private def scan (all : List Row) (i : Nat) (seen : Std.TreeSet Nat)
    (acc : List RollAmendment.Evidence) (rows : List Row)
    (extend : ∀ tail, Projection i rows tail → Projection 0 all (acc.reverse ++ tail)) :
    Check { es : List RollAmendment.Evidence // Projection 0 all es } :=
  match rows with
  | [] => .ok ⟨acc.reverse, by simpa only [List.append_nil] using extend [] .nil⟩
  | row :: rest =>
    match checked : LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ row.raw with
    | .error code => .error code
    | .ok entry =>
      have decoded := (LogEntry.decodeRow_ok checked).1
      let id := num entry.id.val
      if seen.contains id then .error "row.duplicate"
      else if kind : entry.rowType.val = "roll-amend" then
        match attached : row.replacement with
        | none => .error "row.missing"
        | some (body, credential) =>
          if fits : i < 2^64 then
            scan all (i + 1) (seen.insert id) (⟨i.toUInt64, entry, body, credential⟩ :: acc)
              rest fun es tail => by
                rw [List.reverse_cons, List.append_assoc, List.singleton_append]
                exact extend _ (.amend decoded kind attached fits tail)
          else .error "limits.exceeded"
      else if empty : row.replacement = none then
        scan all (i + 1) (seen.insert id) acc rest fun es tail =>
          extend es (.other decoded kind empty tail)
      else .error "encoding.shape"

/-- Each amendment takes its position from the scan. Extra payloads on
    unrelated entries are refused, as are missing amendment bodies. -/
def project (rows : List Row) : Check (List RollAmendment.Evidence) :=
  (scan rows 0 ∅ [] rows fun _ h => h).map Subtype.val

theorem project_ok {rows : List Row} {es : List RollAmendment.Evidence}
    (ok : project rows = .ok es) : Projection 0 rows es := by
  unfold project at ok
  cases h : scan rows 0 ∅ [] rows (fun _ h => h) with
  | error => simp [h, Except.map] at ok
  | ok result =>
    simp only [h, Except.map, Except.ok.injEq] at ok
    exact ok ▸ result.property

/-- Index one row using the decoder and ID comparison used by the projection. -/
def remember (seen : Std.TreeSet Nat) (raw : Bytes) : Check (Std.TreeSet Nat) := do
  let entry ← LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ raw
  let id := num entry.id.val
  if seen.contains id then throw "row.duplicate"
  return seen.insert id

/-- Once the first raw entry has been indexed, any well-formed second entry
    with the same ID is a duplicate, regardless of its body digest. -/
theorem remember_duplicate {seen next : Std.TreeSet Nat} {a b : Bytes} {x y : LogEntry}
    (left : LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ a = .ok x)
    (right : LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ b = .ok y)
    (accepted : remember seen a = .ok next) (same : x.id = y.id) :
    remember next b = .error "row.duplicate" := by
  simp only [remember, left, Bind.bind, Except.bind] at accepted
  split at accepted
  · cases accepted
  · cases accepted
    simp [remember, right, Bind.bind, Except.bind, same]
    rfl

private theorem index_cons {row : Row} {entry : LogEntry} {rest : List Row}
    {seen final : Std.TreeSet Nat}
    (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
    (indexed : ((row :: rest).map Row.raw).foldlM remember seen = .ok final) :
    LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry ∧
      seen.contains (num entry.id.val) = false ∧
      (rest.map Row.raw).foldlM remember (seen.insert (num entry.id.val)) = .ok final := by
  cases h : LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ row.raw with
  | error reason => simp [remember, h, List.foldlM_cons, Except.bind, Bind.bind] at indexed
  | ok e =>
    have eq := Except.ok.inj (decoded.symm.trans (LogEntry.decodeRow_ok h).1)
    subst e
    cases mem : seen.contains (num entry.id.val) <;>
      simp [remember, h, List.foldlM_cons, mem, Except.bind, Bind.bind] at indexed
    exact ⟨rfl, rfl, indexed⟩

private theorem scan_of_projection {i : Nat} {rows : List Row} {es : List RollAmendment.Evidence}
    (p : Projection i rows es) (all : List Row) (acc : List RollAmendment.Evidence)
    (extend : ∀ tail, Projection i rows tail → Projection 0 all (acc.reverse ++ tail))
    {seen final : Std.TreeSet Nat}
    (indexed : (rows.map Row.raw).foldlM remember seen = .ok final) :
    (scan all i seen acc rows extend).map Subtype.val = .ok (acc.reverse ++ es) := by
  induction p generalizing acc seen with
  | nil => simp [scan, Except.map]
  | amend decoded kind attached fits _ ih =>
    obtain ⟨read, fresh, tail⟩ := index_cons decoded indexed
    unfold scan
    split
    next _ h => simp_all
    next _ h =>
      obtain rfl := Except.ok.inj (read.symm.trans h)
      simp only [fresh, Bool.false_eq_true, ite_false, dite_eq_left kind]
      split
      next h => simp_all
      next _ _ h =>
        obtain ⟨rfl, rfl⟩ := Option.some.inj (attached.symm.trans h)
        simp only [dite_eq_left fits]
        rw [ih _ _ tail, List.reverse_cons, List.append_assoc, List.singleton_append]
  | other decoded kind empty _ ih =>
    obtain ⟨read, fresh, tail⟩ := index_cons decoded indexed
    unfold scan
    split
    next _ h => simp_all
    next _ h =>
      obtain rfl := Except.ok.inj (read.symm.trans h)
      simp only [fresh, Bool.false_eq_true, ite_false, dite_eq_right kind, dite_eq_left empty]
      exact ih _ _ tail

/-- The executable projection returns the specified evidence when every raw
    entry passed the row decoder and the single log-wide duplicate-ID check. -/
theorem project_of_indexed {rows : List Row} {es : List RollAmendment.Evidence}
    {seen : Std.TreeSet Nat} (p : Projection 0 rows es)
    (indexed : (rows.map Row.raw).foldlM remember ∅ = .ok seen) :
    project rows = .ok es := by
  exact scan_of_projection p rows [] (fun _ h => h) indexed

/-- A trailing entry of another type carries no amendment evidence. -/
theorem Projection.append_other {i : Nat} {rows : List Row} {es : List RollAmendment.Evidence}
    (p : Projection i rows es) {raw : Bytes} {entry : LogEntry}
    (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
    (kind : entry.rowType.val ≠ "roll-amend") :
    Projection i (rows ++ [⟨raw, none⟩]) es := by
  induction p with
  | nil => exact .other decoded kind rfl .nil
  | amend d k a f _ ih => exact .amend d k a f ih
  | other d k a _ ih => exact .other d k a ih

/-- Appending a fresh, unattached row of another type preserves exactly
    the evidence returned by the executable projection. -/
theorem project_append_other {rows : List Row} {es : List RollAmendment.Evidence}
    {raw : Bytes} {entry : LogEntry} {seen final : Std.TreeSet Nat}
    (prior : project rows = .ok es)
    (indexed : (rows.map Row.raw).foldlM remember ∅ = .ok seen)
    (added : remember seen raw = .ok final)
    (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
    (kind : entry.rowType.val ≠ "roll-amend") :
    project (rows ++ [⟨raw, none⟩]) = .ok es := by
  apply project_of_indexed ((project_ok prior).append_other decoded kind) (seen := final)
  simp only [List.map_append, List.map_cons, List.map_nil, List.foldlM_append, indexed]
  change (remember seen raw >>= fun acc => pure acc) = _
  rw [added]
  rfl

/-- An independent specification on the raw entries alone, without any
    attachments, submitted positions or filters on a voter handle. -/
def amendmentPositions (raw : List Bytes) (start : Nat := 0) : List Nat :=
  (raw.zipIdx start).filterMap fun (bytes, i) =>
    match LogEntry.decode ⟨16, Log.maxEntryBytes⟩ bytes with
    | .error _ => none
    | .ok e => if e.rowType.val = "roll-amend" then some i else none

theorem Projection.positions {i : Nat} {rows : List Row} {es : List RollAmendment.Evidence}
    (p : Projection i rows es) :
    es.map (fun e => e.position.toNat) = amendmentPositions (rows.map Row.raw) i := by
  induction p with
  | nil => rfl
  | amend decoded kind _ fits _ ih =>
    simp only [List.map_cons, UInt64.toNat_ofNat', Nat.mod_eq_of_lt fits, ih]
    simp [amendmentPositions, decoded, kind]
  | other decoded kind _ _ ih =>
    rw [ih]
    simp [amendmentPositions, decoded, kind]

/-- The roles already known here must be in the policy's exclusion list.
    The definition checker must also account for every other authority. -/
def rolesOK (ctx : Roll.Context) (trust : Log.CheckpointTrust) (keys : RollAmendment.Keys) : Bool :=
  let logKeys := trust.intake :: trust.witnesses.map Prod.snd
  keys.separate && logKeys.all (Credential.separate keys.issuer) &&
    logKeys.all (Credential.separate keys.reviewer) &&
    (keys.issuer :: keys.reviewer :: logKeys).all (ctx.policy.authorities.contains ·)

structure Prefix (ctx : Roll.Context) (trust : Log.CheckpointTrust)
    (keys : RollAmendment.Keys) (note : Bytes) (rows : List Row) where
  roles : rolesOK ctx trust keys = true
  log : Log.Verified
  signed : trust.verify note = .ok log
  length : rows.length = log.checkpoint.size
  next : log.checkpoint.size = ctx.position.toNat
  root : Log.mth (rows.map Row.raw) = log.checkpoint.root
  evidence : List RollAmendment.Evidence
  projected : project rows = .ok evidence
  changes : List Roll.Change
  signatures : RollAmendment.Authenticated ctx.version ctx.history.code keys
    evidence changes

/-- Keep the result of the bounded structural scan tied to the original rows. -/
def projectChecked (rows : List Row) : Check { es // project rows = .ok es } :=
  match project rows with
  | .ok es => .ok ⟨es, rfl⟩
  | .error reason => .error reason

def authenticate (ctx : Roll.Context) (trust : Log.CheckpointTrust)
    (keys : RollAmendment.Keys) (note : Bytes) (rows : List Row)
    (projection? : Option { es // project rows = .ok es } := none) :
    Check (Prefix ctx trust keys note rows) := do
  if roles : rolesOK ctx trust keys = true then
    match signed : trust.verify note with
    | .error code => throw code
    | .ok log =>
      if length : rows.length = log.checkpoint.size then
        if next : log.checkpoint.size = ctx.position.toNat then
          let es ← match projection? with
            | some checked => pure checked
            | none => projectChecked rows
          if root : Log.mth (rows.map Row.raw) = log.checkpoint.root then
            let cs ← RollAmendment.verifyAll ctx.version ctx.history.code keys es.val
            return ⟨roles, log, signed, length, next, root, es.val, es.property, cs.val, cs.property⟩
          else throw "log.root"
        else throw "log.root"
      else throw "log.root"
  else throw "definition.invalid"

variable {ctx : Roll.Context} {trust : Log.CheckpointTrust} {keys : RollAmendment.Keys}
  {note : Bytes} {rows : List Row}

/-- Two scans under the same authenticated note see exactly the same
    sequence of log entry bytes, unless the two trees exhibit a collision.
    This does not rule out two different notes for the same position. -/
theorem Prefix.same_entries (p : Prefix ctx trust keys note rows) {other : List Row}
    (q : Prefix ctx trust keys note other) :
    rows.map Row.raw = other.map Row.raw ∨
      Log.CollideIn (Log.mthInputs (rows.map Row.raw)) (Log.mthInputs (other.map Row.raw)) := by
  have same : p.log = q.log := Except.ok.inj (p.signed.symm.trans q.signed)
  apply Log.mth_injective
  · rw [List.length_map, List.length_map, p.length, q.length, same]
  · rw [p.root, q.root, same]

/-- All authenticated changes, in order, occur at exactly the amendment
    positions in the committed log, counting even the non-amendment rows. -/
theorem Prefix.positions (p : Prefix ctx trust keys note rows) :
    p.changes.map (fun c => c.position.toNat) = amendmentPositions (rows.map Row.raw) := by
  have same := congrArg (List.map UInt64.toNat) p.signatures.positions
  simp only [List.map_map, Function.comp_def] at same
  exact same.trans (project_ok p.projected).positions

def Prefix.forHandle (p : Prefix ctx trust keys note rows) (handle : Digest) : List Roll.Change :=
  p.changes.filter (fun c => c.handle == handle)

/-- No caller-supplied position, filter or amendment list. Check the
    actual leaf before choosing the history to feed to the signed ballot. -/
def Prefix.verify (p : Prefix ctx trust keys note rows) (path : Roll.Path)
    (budget : ContestRandomness.Budget) (e : SignedBallot.Evidence) :
    Check (Σ m : Roll.Member ctx.units ctx.history.rollHeadDigest path,
      Roll.Checked ctx path (p.forHandle m.leaf.handle) budget e) := do
  let m ← Roll.checkPath ctx.units ctx.history.rollHeadDigest path
  let r ← Roll.resolveMember ctx m (p.forHandle m.leaf.handle)
  let signed ← SignedBallot.verify r.request.snapshot ctx.policy budget e
  return ⟨m, r, signed⟩

end SafeVote.Format2.RollPrefix
