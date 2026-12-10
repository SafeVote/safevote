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

def authenticate (ctx : Roll.Context) (trust : Log.CheckpointTrust)
    (keys : RollAmendment.Keys) (note : Bytes) (rows : List Row) :
    Check (Prefix ctx trust keys note rows) := do
  if roles : rolesOK ctx trust keys = true then
    match signed : trust.verify note with
    | .error code => throw code
    | .ok log =>
      if length : rows.length = log.checkpoint.size then
        if next : log.checkpoint.size = ctx.position.toNat then
          match projected : project rows with
          | .error code => throw code
          | .ok es =>
            if root : Log.mth (rows.map Row.raw) = log.checkpoint.root then
              let cs ← RollAmendment.verifyAll ctx.version ctx.history.code keys es
              return ⟨roles, log, signed, length, next, root, es, projected, cs.val, cs.property⟩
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
