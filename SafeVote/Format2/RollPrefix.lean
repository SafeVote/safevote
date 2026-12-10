import SafeVote.Format2.RollAmendment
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

/-- Each amendment takes its position from the scan. Extra payloads on
    unrelated entries are refused, as are missing amendment bodies. -/
def project (rows : List Row) : Check (List RollAmendment.Evidence) := do
  let mut seen : Std.TreeSet Nat := ∅
  let mut amendments := []
  for row in rows, i in [:rows.length] do
    let entry ← LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw
    let id := num entry.id.val
    require (!seen.contains id) "row.duplicate"
    seen := seen.insert id
    if entry.rowType.val == "roll-amend" then
      let some (body, credential) := row.replacement | throw "row.missing"
      require (i < 2^64) "limits.exceeded"
      amendments := (⟨i.toUInt64, entry, body, credential⟩ : RollAmendment.Evidence) :: amendments
    else require row.replacement.isNone "encoding.shape"
  return amendments.reverse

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
