import SafeVote.Format2.Definition
import SafeVote.Format2.CeremonyCommit
import SafeVote.Format2.CeremonyKeys
import SafeVote.Format2.CeremonyShare
import SafeVote.Format2.CeremonyFinal

/-! # Public replay of the signed integer ceremony (§§3.6 and 9.2)

Read the same raw prefix as the checkpoint verifier. Bodies are supplied
separately in entry order. Wrapped shares stay private. The finals attest
to private receipt and processing, which public replay cannot observe. -/

namespace SafeVote.Format2.Ceremony
open Profile Cbor

structure Budget where
  maxRows : Nat
  maxCells : UInt64

private def ids (xs : List Digest) : Value := .array (xs.map fun x => .bytes x.val)

private def hash (label : String) (fields : List Value) : Digest :=
  ContestProof.digest (("sv2/" ++ label).toUTF8.push 0 ++ Cbor.encode (.array fields))

def record (hd : Digest) (commits shares : List Digest) : Digest :=
  hash "guardian-record" [.bytes hd.val, ids commits, ids shares]

def ceremonyHash (hd : Digest) (commits shares finals : List Digest) : Digest :=
  hash "ceremony" [.bytes hd.val, ids commits, ids shares, ids finals]

structure Result where
  guardianRecord : Digest
  digest : Digest
  keys : ElectionContext.Keys
  entries : List Bytes

private abbrev Rows := List (RollPrefix.Row × Bytes)

private def next (rows : Rows) : Check (LogEntry × Bytes × Rows) := do
  let (row, body) :: rest := rows | throw "ceremony.incomplete"
  require row.replacement.isNone "encoding.shape"
  let entry ← LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw
  return (entry, body, rest)

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin : Digest} {raw : Bytes}

def replay (d : Definition.Checked caps mode pin raw) (budget : Budget)
    (rows : List RollPrefix.Row) (bodies : List Bytes) : Check Result := do
  let a := d.election.authorities
  let n := a.guardians.length
  let count := n * (n + 1)
  require (count ≤ budget.maxRows && n * a.threshold.toNat ≤ budget.maxCells.toNat)
    "limits.exceeded"
  let prefixRows := rows.take count
  require (prefixRows.length == count && (bodies.take (count + 1)).length == count)
    "ceremony.incomplete"
  match valid : Authorities.validate a with
  | .error reason => throw reason
  | .ok () =>
    let hd := ElectionContext.definition pin
    let mut rest := prefixRows.zip bodies
    let mut commits := []
    let mut matrix := []
    for i in [1:n+1] do
      let (entry, body, later) ← next rest
      let checked ← CeremonyCommit.verifyWith 1 pin a valid i.toUInt64 ⟨entry, body⟩
      matrix := checked.body.commitments :: matrix
      commits := entry.id :: commits
      rest := later
    commits := commits.reverse
    let derived ← CeremonyKeys.derive n.toUInt64 a.threshold budget.maxCells matrix.reverse
    let mut shares := []
    for i in [1:n+1] do
      for j in [1:n+1] do
        if i != j then
          let (entry, body, later) ← next rest
          let _ ← CeremonyShare.verifyWith 1 pin a valid i.toUInt64 j.toUInt64 ⟨entry, body⟩
          shares := entry.id :: shares
          rest := later
    shares := shares.reverse
    let guardianRecord := record hd commits shares
    let mut finals := []
    for i in [1:n+1] do
      let (entry, body, later) ← next rest
      let _ ← CeremonyFinal.verifyWith 1 pin a valid i.toUInt64 guardianRecord derived.keys ⟨entry, body⟩
      finals := entry.id :: finals
      rest := later
    require rest.isEmpty "ceremony.incomplete"
    return ⟨guardianRecord, ceremonyHash hd commits shares finals.reverse,
      derived.keys, prefixRows.map RollPrefix.Row.raw⟩

def Result.inputs (r : Result) (path : Roll.Path) (expected : Digest) : Definition.Inputs :=
  ⟨ContestProof.digest path.headBody, r.digest, r.keys, r.entries, expected⟩

structure Verified (d : Definition.Checked caps mode pin raw) (budget : Budget)
    (rows : List RollPrefix.Row) (bodies : List Bytes) (expected : Digest)
    (note lock : Bytes) (pos : LockedLog.Position) (earlier : List LockedLog.Earlier)
    (path : Roll.Path) (work : ContestRandomness.Budget) (e : SignedBallot.Evidence) where
  ceremony : Result
  replayed : replay d budget rows bodies = .ok ceremony
  checked : Definition.Verified d (ceremony.inputs path expected) rows note lock pos earlier path work e

/-- The verifier receives no separate ceremony digest, keys, style or
    signing policy. All are derived from the pinned bytes and the log. -/
def verify (d : Definition.Checked caps mode pin raw) (budget : Budget)
    (rows : List RollPrefix.Row) (bodies : List Bytes) (expected : Digest)
    (note lock : Bytes) (pos : LockedLog.Position) (earlier : List LockedLog.Earlier)
    (path : Roll.Path) (work : ContestRandomness.Budget) (e : SignedBallot.Evidence) :
    Check (Verified d budget rows bodies expected note lock pos earlier path work e) := do
  require (path.headBody.size ≤ 16 * 1024 * 1024) "row.oversize"
  match replayed : replay d budget rows bodies with
  | .error code => throw code
  | .ok result =>
    let checked ← d.verify (result.inputs path expected) rows note lock pos earlier path work e
    return ⟨result, replayed, checked⟩

theorem Verified.pins {d : Definition.Checked caps mode pin raw} {budget : Budget}
    {rows : List RollPrefix.Row} {bodies : List Bytes} {expected : Digest}
    {note lock : Bytes} {pos : LockedLog.Position} {earlier : List LockedLog.Earlier}
    {path : Roll.Path} {work : ContestRandomness.Budget} {e : SignedBallot.Evidence}
    (v : Verified d budget rows bodies expected note lock pos earlier path work e) :
    sha raw = v.checked.view.locked.body.definitionDigest.val ∧
    sha path.headBody = v.checked.view.locked.body.rollHeadDigest.val ∧
    ElectionContext.election pin (ContestProof.digest path.headBody)
      v.ceremony.digest v.ceremony.keys = expected := by
  refine ⟨(congrArg sha d.canonical).trans v.checked.locked.1, ?_, v.checked.locked.2⟩
  have roll : v.checked.view.locked.body.rollHeadDigest = ContestProof.digest path.headBody :=
    v.checked.view.locked.roll
  rw [roll]
  rfl

end SafeVote.Format2.Ceremony
