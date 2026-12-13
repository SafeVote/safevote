import SafeVote.Format2.Ceremony
import SafeVote.Format2.WriteInOpening
import SafeVote.Format2.CountRow
import SafeVote.Format2.TallyLog

/-! Signed guardian factor attachments (§10.2), for a supplied final mix output.
    This module does not authenticate the final mix, canvass root, or layout. -/
namespace SafeVote.Format2.OpenRow
open Cbor Profile

abbrev Digests := { xs : List Digest // 1 ≤ xs.length ∧ xs.length ≤ headerLimit }
structure Body where
  unit : Digest
  guardian : UInt64
  final : Digest
  chunks : Digests
  signature : Close.Field

def codec : Codec Body :=
  (Codec.record (.field (.bytes 32) (.field .uint64 (.field (.bytes 32)
    (.field (.list (.bytes 32) 1 headerLimit) (.field (.bytesUpTo headerLimit) .nil)))))).iso
    (fun (u,i,f,cs,s,()) => ⟨u,i,f,cs,s⟩)
    (fun b => (b.unit,b.guardian,b.final,b.chunks,b.signature,()))

def fields (b : Body) : List Value := [.bytes b.unit.val,.uint b.guardian,.bytes b.final.val,
  .array (b.chunks.val.map fun d => .bytes d.val)]

def message (code : Digest) (b : Body) : Bytes := "sv2/id".toUTF8.push 0 ++
  Cbor.encode (.array [.bytes code.val,.text "open-row",.uint 1,.array (fields b)])

theorem body_fields (b : Body) : codec.enc b = .array (fields b ++ [.bytes b.signature.val]) := rfl

/-- Caller supplies the final stage ID, actual ciphertext chunks and unit from the mix.
    Input-to-final continuity, shuffle proof, and witnessed inclusion remain premises. -/
structure SuppliedStage where
  unit : Digest
  final : Digest
  chunks : Array (Array WriteInOpening.Row)

structure Attachment where
  entry : Bytes
  body : Bytes
  chunks : Array Bytes

private def context := "sv2/mldsa65-p384/open-row".toUTF8

private def publicOK (b : Body) : List Value → Bool
  | [.bytes u,.uint i] => u == b.unit.val && i == b.guardian
  | _ => false

private theorem publicOK_fields {b fs} (ok : publicOK b fs = true) :
    fs = [.bytes b.unit.val,.uint b.guardian] := by
  unfold publicOK at ok
  split at ok
  · simp only [Bool.and_eq_true, beq_iff_eq] at ok
    rw [ok.1, ok.2]
  · cases ok

structure Signed (a : Authorities.Block) (code : Digest) (s : SuppliedStage) (raw : Attachment) where
  entry : LogEntry
  body : Body
  guardian : Authorities.Guardian
  canonicalEntry : raw.entry = LogEntry.codec.encode entry
  canonicalBody : raw.body = codec.encode body
  kind : entry.rowType.val = "open-row" ∧ entry.version = 1 ∧ entry.critical = true
  id : entry.id.val = sha (message code body)
  digest : entry.bodyDigest.val = sha raw.body
  projection : entry.publicFields = [.bytes body.unit.val,.uint body.guardian]
  placed : body.unit.val = s.unit.val ∧ body.final.val = s.final.val
  positive : 0 < body.guardian
  enrolled : a.guardians[body.guardian.toNat - 1]? = some guardian
  index : guardian.index = body.guardian
  signed : Sig.verify (.composite ElectionLock.algorithm) guardian.key.pub (message code body)
    body.signature.val context = true

def witness {α : Type} (result : Check α) : Check {x // result = .ok x} :=
  match result with
  | .error why => .error why
  | .ok x => .ok ⟨x,rfl⟩

private def ensure (p : Prop) [Decidable p] (why : String) : Check (PLift p) :=
  if h : p then .ok ⟨h⟩ else .error why

private def authenticate (a : Authorities.Block) (code : Digest) (s : SuppliedStage)
    (raw : Attachment) : Check (Signed a code s raw) := do
  let ⟨e,eok⟩ ← witness (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw.entry)
  let ⟨kind⟩ ← ensure (e.rowType.val = "open-row" ∧ e.version = 1 ∧ e.critical = true) "encoding.shape"
  require (raw.body.size ≤ headerLimit) "row.oversize"
  let ⟨hashed⟩ ← ensure (e.bodyDigest.val = sha raw.body) "row.body-digest"
  require (withinNodes raw.body (headerLimit / 32 + 8) 1 0) "limits.exceeded"
  match bok : codec.decode ⟨16,headerLimit⟩ raw.body with
  | .error e => throw e.code
  | .ok b =>
    let ⟨id⟩ ← ensure (e.id.val = sha (message code b)) "row.id"
    let ⟨proj⟩ ← ensure (publicOK b e.publicFields = true) "row.public"
    let ⟨placed⟩ ← ensure (b.unit.val = s.unit.val ∧ b.final.val = s.final.val) "tally.input"
    let ⟨pos⟩ ← ensure (0 < b.guardian) "row.signature"
    match enrolled : a.guardians[b.guardian.toNat-1]? with
    | none => throw "row.signature"
    | some g =>
      let ⟨idx⟩ ← ensure (g.index = b.guardian) "row.signature"
      let ⟨sig⟩ ← ensure (Sig.verify (.composite ElectionLock.algorithm) g.key.pub
        (message code b) b.signature.val context = true) "row.signature"
      return ⟨e,b,g,(LogEntry.decode_ok eok).1,(codec.encode_of_decode bok),
        kind,id,hashed,publicOK_fields proj,placed,pos,enrolled,idx,sig⟩

private def maxChunk := 16 * 1024 * 1024

private def column : Value → Check SumShares.Factor
  | .array [.bytes f,.array [.bytes c,.bytes v]] => do
    require (f.size == 512 && c.size == 32 && v.size == 32) "suite.element"
    return (f,c,v)
  | _ => throw "encoding.shape"

abbrev FactorChunk := Array (Array SumShares.Factor)

private def readFactorChunk (digest : Digest) (chunk : Bytes) (expected : Array WriteInOpening.Row)
    (width : Nat) : Check FactorChunk := do
  require (chunk.size ≤ maxChunk) "row.oversize"
  require (sha chunk == digest.val) "row.body-digest"
  require (withinNodes chunk (6 * (maxChunk / 512) + 1) 1 0) "limits.exceeded"
  let .ok (.array rows) := Cbor.decode ⟨16,maxChunk⟩ chunk | throw "encoding.shape"
  require (!rows.isEmpty && rows.length == expected.size) "tally.quorum"
  let mut result := #[]
  for value in rows, cts in expected do
    let .array cols := value | throw "encoding.shape"
    require (!cols.isEmpty && cols.length == cts.size && cts.size == width) "tally.quorum"
    result := result.push (← cols.mapM column).toArray
  return result

/-- All ordered chunk bytes, row counts and column counts are checked; only the requested
    row of factors survives. Group membership and share equations are checked by the consumer. -/
def factors (s : SuppliedStage) (hashes : List Digest) (raw : Array Bytes) (k r : Nat) :
    Check (Array SumShares.Factor) := do
  require (raw.size == hashes.length && raw.size == s.chunks.size && k < raw.size) "tally.quorum"
  let some target := s.chunks[k]? >>= (·[r]?) | throw "tally.quorum"
  let mut selected := none
  for digest in hashes, chunk in raw, expected in s.chunks, ci in [:raw.size] do
    let fs ← readFactorChunk digest chunk expected target.size
    if ci == k then selected := fs[r]?
  let some fs := selected | throw "tally.quorum"
  return fs

structure Member (a : Authorities.Block) (code : Digest) (s : SuppliedStage) (k r : Nat)
    (raw : Attachment) where
  checked : Signed a code s raw
  values : Array SumShares.Factor
  attached : factors s checked.body.chunks.val raw.chunks k r = .ok values

def verifyMember (a : Authorities.Block) (code : Digest) (s : SuppliedStage) (k r : Nat)
    (raw : Attachment) : Check (Member a code s k r raw) := do
  let row ← authenticate a code s raw
  match h : factors s row.body.chunks.val raw.chunks k r with
  | .error e => throw e
  | .ok fs => return ⟨row,fs,h⟩

def locate (s : SuppliedStage) (k r : Nat) : Check (UInt64 × WriteInOpening.Row) := do
  let some chunk := s.chunks[k]? | throw "tally.quorum"
  let some row := chunk[r]? | throw "tally.quorum"
  let mut prior := r
  for i in [:k] do prior := prior + s.chunks[i]!.size
  require (prior < 2^64) "limits.exceeded"
  return (prior.toUInt64,row)

/-- Local batch budget, independent of the registry limit on each body. Count
    before parsing attachments or doing any signature or share verification. -/
def fits (raw : List Attachment) : Bool := Id.run do
  let mut total := 0
  for x in raw do
    if x.chunks.size > headerLimit / 32 then return false
    total := total + x.entry.size + x.body.size
    if total > CountRow.maxBytes then return false
    for c in x.chunks do
      total := total + max 1 c.size
      if total > CountRow.maxBytes then return false
  return true

structure GuardianTable where
  guardian : UInt64
  chunks : Array FactorChunk

private def checkThreshold (a : Authorities.Block) (rows : List α) : Check Unit := do
  Authorities.validate a
  require (a.guardians.length ≤ 64 && a.threshold.toNat ≥ 2 &&
    (rows.take 65).length == a.threshold.toNat) "tally.quorum"

private def stageWidth (s : SuppliedStage) : Check Nat := do
  let some first := s.chunks[0]? >>= (·[0]?) | throw "tally.quorum"
  return first.size

private def checkedHeader (a : Authorities.Block) (code : Digest) (s : SuppliedStage)
    (raw : Attachment) : Check Body := do
  let signed ← authenticate a code s raw
  require (signed.body.chunks.val.length == s.chunks.size) "tally.quorum"
  return signed.body

/-- Authenticate detached header bytes before loading any factors. The returned
    bodies have distinct enrolled signers and one signed digest per final chunk.
    The caller checks witnessed placement of the entries. -/
def verifyHeaders (a : Authorities.Block) (code : Digest) (s : SuppliedStage)
    (rows : List TallyLog.Row) : Check (List Body) := do
  checkThreshold a rows
  let raw := rows.map fun r => (⟨r.raw, r.body, #[]⟩ : Attachment)
  require (fits raw) "limits.exceeded"
  let _ ← stageWidth s
  let bodies ← raw.mapM (checkedHeader a code s)
  require (bodies.map Body.guardian).Nodup "tally.quorum"
  return bodies

/-- Load the chunk at its signed index from a body returned by verifyHeaders.
    Group membership and share equations are checked when opening ciphertexts. -/
def verifyFactor (s : SuppliedStage) (b : Body) (i : Nat) (raw : Bytes) : Check FactorChunk := do
  require (b.unit.val == s.unit.val && b.final.val == s.final.val) "tally.input"
  require (b.chunks.val.length == s.chunks.size) "tally.quorum"
  let width ← stageWidth s
  let some digest := b.chunks.val[i]? | throw "tally.quorum"
  let some expected := s.chunks[i]? | throw "tally.quorum"
  readFactorChunk digest raw expected width

/-- Authenticate the threshold's signatures and all signed chunks once for
a complete unit. Each cell proof is checked when its ciphertext is opened. -/
def verifyTables (a : Authorities.Block) (code : Digest) (s : SuppliedStage)
    (raw : List Attachment) : Check (List GuardianTable) := do
  checkThreshold a raw
  require (fits raw) "limits.exceeded"
  let width ← stageWidth s
  let tables ← raw.mapM fun x => do
    let b ← checkedHeader a code s x
    require (x.chunks.size == s.chunks.size) "tally.quorum"
    let mut chunks := #[]
    for digest in b.chunks.val, chunk in x.chunks, expected in s.chunks do
      chunks := chunks.push (← readFactorChunk digest chunk expected width)
    return (⟨b.guardian, chunks⟩ : GuardianTable)
  require (tables.map GuardianTable.guardian).Nodup "tally.quorum"
  return tables

private def asGuardian (m : Member a code s k r raw) : WriteInOpening.Guardian :=
  (m.checked.body.guardian,m.values)

def selectGuardians (a : Authorities.Block) (code : Digest) (s : SuppliedStage) (k r : Nat)
    (raw : List Attachment) : Check (List WriteInOpening.Guardian) :=
  raw.mapM fun evidence => asGuardian <$> verifyMember a code s k r evidence

structure Verified (d : Definition.Checked caps .test pin definition) (budget : Ceremony.Budget)
    (entries : List RollPrefix.Row) (bodies : List Bytes) (roll code root : Digest)
    (s : SuppliedStage) (k r : Nat) (layout : WriteInChunks.Layout) (first slot : Nat)
    (raw : List Attachment) where
  ceremony : Ceremony.Result
  replayed : Ceremony.replay d budget entries bodies = .ok ceremony
  pinned : ElectionContext.election pin roll ceremony.digest ceremony.keys = code
  position : UInt64
  ciphertexts : WriteInOpening.Row
  located : locate s k r = .ok (position,ciphertexts)
  guardians : List WriteInOpening.Guardian
  attached : selectGuardians d.election.authorities code s k r raw = .ok guardians
  opened : WriteInOpening.Checked ⟨code,root,s.unit,position⟩ ceremony.keys
    d.election.authorities.threshold.toNat layout first slot ciphertexts guardians

/-- Each input attachment has a checked signer and contributes its own exact
    selected factor vector at the same position in the decryption quorum. -/
theorem select_at {a code s k r raw gs} (ok : selectGuardians a code s k r raw = .ok gs) :
    ∀ (i : Nat) x, raw[i]? = some x → ∃ m : Member a code s k r x,
      verifyMember a code s k r x = .ok m ∧ gs[i]? = some (m.checked.body.guardian,m.values) := by
  unfold selectGuardians at ok
  induction raw generalizing gs with
  | nil => simp
  | cons x xs ih =>
    rw [List.mapM_cons] at ok
    cases h : verifyMember a code s k r x with
    | error why => simp [h,Functor.map,Except.map,bind,Except.bind] at ok
    | ok m =>
      simp only [h,Functor.map,Except.map,bind,Except.bind] at ok
      obtain ⟨rest, checked, eq⟩ := Profile.Checked.bind_ok.mp ok
      cases eq
      intro i v hv
      cases i with
      | zero => cases hv; exact ⟨m,h,rfl⟩
      | succ j => exact ih checked j v hv

/-- One text slot, with pinned ceremony, authenticated opening statements, and the
    share equations for its exact global row/column positions. The result certifies
    only the supplied stage. It does not authorize opened ballots or CVR issuance. -/
def openText (d : Definition.Checked caps .test pin definition) (budget : Ceremony.Budget)
    (entries : List RollPrefix.Row) (bodies : List Bytes) (roll code root : Digest)
    (s : SuppliedStage) (k r : Nat) (layout : WriteInChunks.Layout) (first slot : Nat)
    (raw : List Attachment) : Check (Verified d budget entries bodies roll code root s k r layout first slot raw) := do
  let a := d.election.authorities
  require (a.guardians.length ≤ 64 && (raw.take 65).length == a.threshold.toNat) "tally.quorum"
  require (fits raw) "limits.exceeded"
  let ⟨ceremony,replayed⟩ ← witness (Ceremony.replay d budget entries bodies)
  let ⟨pinned⟩ ← ensure (ElectionContext.election pin roll ceremony.digest ceremony.keys = code) "lock.code"
  let ⟨(position,cts),located⟩ ← witness (locate s k r)
  let ⟨guardians,attached⟩ ← witness (selectGuardians a code s k r raw)
  let checked ← WriteInOpening.verify ⟨code,root,s.unit,position⟩ ceremony.keys a.threshold.toNat
    layout first slot cts guardians
  return ⟨ceremony,replayed,pinned,position,cts,located,guardians,attached,checked⟩

end SafeVote.Format2.OpenRow
