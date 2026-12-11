import SafeVote.Format2.Definition
import SafeVote.Format2.CeremonyCommit
import SafeVote.Format2.CeremonyKeys
import SafeVote.Format2.CeremonyPairs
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

abbrev Rows := List (RollPrefix.Row × Bytes)

private def next (rows : Rows) : Check (LogEntry × Bytes × Rows) := do
  let (row, body) :: rest := rows | throw "ceremony.incomplete"
  require row.replacement.isNone "encoding.shape"
  let entry ← LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw
  return (entry, body, rest)

/-- Each step consumes one raw log entry and its exact body, checks that
    direction under the roster, and emits the ID used in the guardian record.
    The empty case leaves neither spare rows nor unverified output IDs. -/
inductive ShareTrace (pin : Digest) (a : Authorities.Block) (valid : Authorities.validate a = .ok ()) :
    List (Nat × Nat) → Rows → List Digest → Prop where
  | nil : ShareTrace pin a valid [] [] []
  | cons {i j : Nat} {row : RollPrefix.Row} {entry : LogEntry} {body : Bytes} {pairs rows ids}
      (empty : row.replacement = none)
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
      (checked : CeremonyShare.Checked 1 pin a i.toUInt64 j.toUInt64 ⟨entry, body⟩)
      (verified : CeremonyShare.verifyWith 1 pin a valid i.toUInt64 j.toUInt64
        ⟨entry, body⟩ = .ok checked)
      (ordered : checked.body.sender.toNat = i ∧ checked.body.recipient.toNat = j)
      (rest : ShareTrace pin a valid pairs rows ids) :
      ShareTrace pin a valid ((i,j) :: pairs) ((row,body) :: rows) (entry.id :: ids)

/-- Common preflight bound for full and streamed signed ceremony replay. -/
def within (n : Nat) (k : UInt64) (budget : Budget) : Bool :=
  n < 2^64 && n * (n + 1) ≤ budget.maxRows && n * k.toNat ≤ budget.maxCells.toNat

/-- The continuation is a proof only. At runtime the scan is tail-recursive
    with the same reversed ID accumulator as the commitment and final scans. -/
private def scan (pin : Digest) (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (all : Rows) (pairs : List (Nat × Nat)) (rows : Rows) (acc : List Digest)
    (fits : ∀ i j, (i,j) ∈ pairs → i < 2^64 ∧ j < 2^64)
    (extend : ∀ tail, ShareTrace pin a valid pairs rows tail →
      ShareTrace pin a valid (CeremonyPairs.pairs a.guardians.length) all (acc.reverse ++ tail)) :
    Check { ids : List Digest // ShareTrace pin a valid (CeremonyPairs.pairs a.guardians.length) all ids } :=
  match pairs, rows with
  | [], [] => .ok ⟨acc.reverse, by simpa only [List.append_nil] using extend [] .nil⟩
  | (i,j) :: later, (row,body) :: rest =>
    if empty : row.replacement = none then
      match decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw with
      | .error code => .error code
      | .ok entry =>
        match verified : CeremonyShare.verifyWith 1 pin a valid i.toUInt64 j.toUInt64 ⟨entry,body⟩ with
        | .error code => .error code
        | .ok checked =>
          scan pin a valid all later rest (entry.id :: acc)
            (fun x y h => fits x y (List.mem_cons_of_mem _ h)) fun ids tail => by
              rw [List.reverse_cons, List.append_assoc, List.singleton_append]
              apply extend
              refine .cons empty decoded checked verified ?_ tail
              obtain ⟨hi,hj⟩ := fits i j List.mem_cons_self
              simp only [checked.ordered.1, checked.ordered.2, UInt64.toNat_ofNat',
                Nat.mod_eq_of_lt hi, Nat.mod_eq_of_lt hj, and_self]
    else .error "encoding.shape"
  | _, _ => .error "ceremony.incomplete"

/-- Check the budget before allocating the ordered pairs, even when called
    separately from replay. Only the share slice belongs in this scan. -/
def scanShares (pin : Digest) (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (budget : Budget) (rows : Rows) :
    Check { ids : List Digest // ShareTrace pin a valid (CeremonyPairs.pairs a.guardians.length) rows ids } :=
  let n := a.guardians.length
  if room : within n a.threshold budget then
    if rows.length = n * (n - 1) then
      scan pin a valid rows (CeremonyPairs.pairs n) rows [] (by
        intro i j mem
        obtain ⟨_,hi,_,hj,_⟩ := CeremonyPairs.mem_pairs.mp mem
        have bound : n < 2^64 := by
          simp only [within, Bool.and_eq_true, decide_eq_true_eq] at room
          exact room.1.1
        exact ⟨Nat.lt_of_le_of_lt hi bound, Nat.lt_of_le_of_lt hj bound⟩) (fun _ h => h)
    else .error "ceremony.incomplete"
  else .error "limits.exceeded"

theorem ShareTrace.lengths {pin : Digest} {a : Authorities.Block} {valid} {pairs rows ids}
    (trace : ShareTrace pin a valid pairs rows ids) :
    rows.length = pairs.length ∧ ids.length = pairs.length := by
  induction trace with
  | nil => exact ⟨rfl, rfl⟩
  | cons _ _ _ _ _ _ ih => simp only [List.length_cons, ih.1, ih.2, and_self]

/-- Projecting away the certificate, as replay does, preserves the exact
    correspondence of inputs and IDs to the duplicate-free ordered pairs. -/
theorem scanShares_ok {pin : Digest} {a : Authorities.Block} {valid} {budget : Budget}
    {rows : Rows} {ids : List Digest}
    (ok : (scanShares pin a valid budget rows).map Subtype.val = .ok ids) :
    let n := a.guardians.length
    ShareTrace pin a valid (CeremonyPairs.pairs n) rows ids ∧
    (CeremonyPairs.pairs n).Nodup ∧ rows.length = n * (n - 1) ∧ ids.length = rows.length := by
  cases result : scanShares pin a valid budget rows with
  | error => simp [result, Except.map] at ok
  | ok checked =>
    simp only [result, Except.map, Except.ok.injEq] at ok
    subst ids
    obtain ⟨rowsEq, idsEq⟩ := checked.property.lengths
    exact ⟨checked.property, CeremonyPairs.nodup_pairs _,
      rowsEq.trans (CeremonyPairs.length_pairs _), idsEq.trans rowsEq.symm⟩

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin : Digest} {raw : Bytes}

/-- The complete public transcript before any final statements exist. -/
structure Exchange where
  commits : List Digest
  shares : List Digest
  keys : ElectionContext.Keys

def Exchange.guardianRecord (x : Exchange) (pin : Digest) : Digest :=
  record (ElectionContext.definition pin) x.commits x.shares

/-- Share the commitment and delivery checks between the recipient preparing
    a final and the public verifier replaying a completed ceremony. -/
def checkExchange (d : Definition.Checked caps mode pin raw) (budget : Budget)
    (valid : Authorities.validate d.election.authorities = .ok ())
    (rows : Rows) : Check Exchange := do
  let a := d.election.authorities
  let n := a.guardians.length
  require (within n a.threshold budget) "limits.exceeded"
  require ((rows.take (n * n + 1)).length == n * n) "ceremony.incomplete"
  let mut rest := rows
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
  let checked ← scanShares pin a valid budget rest
  return ⟨commits, checked.val, derived.keys⟩

def replay (d : Definition.Checked caps mode pin raw) (budget : Budget)
    (rows : List RollPrefix.Row) (bodies : List Bytes) : Check Result := do
  let a := d.election.authorities
  let n := a.guardians.length
  let count := n * (n + 1)
  require (within n a.threshold budget) "limits.exceeded"
  let prefixRows := rows.take count
  require (prefixRows.length == count && (bodies.take (count + 1)).length == count)
    "ceremony.incomplete"
  match valid : Authorities.validate a with
  | .error reason => throw reason
  | .ok () =>
    let hd := ElectionContext.definition pin
    let (exchange, remaining) := (prefixRows.zip bodies).splitAt (n * n)
    let checked ← checkExchange d budget valid exchange
    let guardianRecord := checked.guardianRecord pin
    let mut rest := remaining
    let mut finals := []
    for i in [1:n+1] do
      let (entry, body, later) ← next rest
      let _ ← CeremonyFinal.verifyWith 1 pin a valid i.toUInt64 guardianRecord checked.keys ⟨entry, body⟩
      finals := entry.id :: finals
      rest := later
    require rest.isEmpty "ceremony.incomplete"
    return ⟨guardianRecord, ceremonyHash hd checked.commits checked.shares finals.reverse,
      checked.keys, prefixRows.map RollPrefix.Row.raw⟩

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
