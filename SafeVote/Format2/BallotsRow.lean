import SafeVote.Format2.OpenRow

/-! Signed opened-ballot statements (§10.2) against the supplied final-stage
    ciphertexts. This relation authenticates the report and its audit IDs.
    Shuffle validity, decryption of marks and text, and log placement are
    premises for using those statements in an election result. -/
namespace SafeVote.Format2.BallotsRow
open Cbor Profile

abbrev Items (α : Type) (lo : Nat) :=
  { xs : List α // lo ≤ xs.length ∧ xs.length ≤ BallotPart.maxBytes }
abbrev WriteIn := UInt64 × UInt64 × Option (Text BallotPart.maxBytes)

structure Opened where
  auditId : Digest
  marks : Items (Items UInt64 0) 1
  writeIns : Items WriteIn 0

private def writes : Codec WriteIn :=
  (Codec.record (.field .uint64 (.field .uint64 (.field (.option (.text BallotPart.maxBytes)) .nil)))).iso
    (fun (contest,slot,text,()) => (contest,slot,text))
    (fun (contest,slot,text) => (contest,slot,text,()))

def opened : Codec Opened :=
  (Codec.record (.field (.bytes 32)
    (.field (.list (.list .uint64 0 BallotPart.maxBytes) 1 BallotPart.maxBytes)
      (.field (.list writes 0 BallotPart.maxBytes) .nil)))).iso
    (fun (id,marks,ws,()) => ⟨id,marks,ws⟩)
    (fun b => (b.auditId,b.marks,b.writeIns,()))

structure Body where
  unit : Digest
  chunk : UInt64
  ballots : Items Opened 1
  member : UInt64
  signature : Close.Field

private def memberSig := Codec.record (.field .uint64 (.field (.bytesUpTo headerLimit) .nil))
private def ballots := Codec.list opened 1 BallotPart.maxBytes

def codec : Codec Body :=
  (Codec.record (.field (.bytes 32) (.field .uint64 (.field ballots (.field memberSig .nil))))).iso
    (fun (unit,chunk,bs,(i,sig,()),()) => ⟨unit,chunk,bs,i,sig⟩)
    (fun b => (b.unit,b.chunk,b.ballots,(b.member,b.signature,()),()))

def fields (b : Body) : List Value := [.bytes b.unit.val,.uint b.chunk,ballots.enc b.ballots]

def message (code : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array [.bytes code.val,.text "ballots-row",.uint 1,.array (fields b)])

theorem body_fields (b : Body) :
    codec.enc b = .array (fields b ++ [.array [.uint b.member,.bytes b.signature.val]]) := rfl

/-- The exact ordered ciphertext pairs from this *row*, with no chunk number,
    stage ID, plaintext marks, signer or tracker in the audit hash. -/
def auditId (code unit : Digest) (row : WriteInOpening.Row) : Digest :=
  ⟨sha ("sv2/audit-id".toUTF8.push 0 ++ Cbor.encode (.array [.bytes code.val,.bytes unit.val,
    .array (row.toList.map fun (a,b) => .array [.bytes a,.bytes b])])),Log.sha_size _⟩

structure Attachment where
  entry : Bytes
  body : Bytes

private def context := "sv2/mldsa65-p384/ballots-row".toUTF8

private def ensure (p : Prop) [Decidable p] (why : String) : Check (PLift p) :=
  if h : p then .ok ⟨h⟩ else .error why

private def project (b : Body) : List Value → Bool
  | [.bytes unit,.uint chunk] => unit == b.unit.val && chunk == b.chunk
  | _ => false

private theorem projection {fs : List Value} {b : Body} (ok : project b fs = true) :
    fs = [.bytes b.unit.val,.uint b.chunk] := by
  unfold project at ok
  split at ok
  · simp only [Bool.and_eq_true, beq_iff_eq] at ok
    rw [ok.1,ok.2]
  · cases ok

structure Signed (a : Authorities.Block) (code : Digest) (stage : OpenRow.SuppliedStage)
    (index : Nat) (raw : Attachment) where
  entry : LogEntry
  body : Body
  signer : Authorities.Signer
  canonicalEntry : raw.entry = LogEntry.codec.encode entry
  canonicalBody : raw.body = codec.encode body
  kind : entry.rowType.val = "ballots-row" ∧ entry.version = 1 ∧ entry.critical = true
  id : entry.id.val = sha (message code body)
  hashed : entry.bodyDigest.val = sha raw.body
  projected : entry.publicFields = [.bytes body.unit.val,.uint body.chunk]
  placed : body.unit.val = stage.unit.val ∧ body.chunk.toNat = index
  enrolled : a.canvass[body.member.toNat]? = some signer
  signed : Sig.verify (.composite ElectionLock.algorithm) signer.key.pub (message code body)
    body.signature.val context = true
  rows : Array WriteInOpening.Row
  located : stage.chunks[index]? = some rows
  audited : body.ballots.val.map Opened.auditId = rows.toList.map (auditId code stage.unit)

private def boundedColumns (rows : Array WriteInOpening.Row) (budget : Nat) : Check Nat := do
  require (!rows.isEmpty) "tally.input"
  require (rows.size ≤ budget) "limits.exceeded"
  let mut n := budget
  for row in rows do
    require (!row.isEmpty) "tally.input"
    require (row.size ≤ n) "limits.exceeded"
    require (row.all fun (a,b) => a.size == 512 && b.size == 512) "suite.element"
    n := n - row.size
  return n

private def checkRows (a : Authorities.Block) (code : Digest) (stage : OpenRow.SuppliedStage)
    (index : Nat) (raw : Attachment) (rows : Array WriteInOpening.Row)
    (located : stage.chunks[index]? = some rows) : Check (Signed a code stage index raw) := do
  match eok : LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw.entry with
  | .error reason => throw reason
  | .ok e =>
    let ⟨kind⟩ ← ensure (e.rowType.val = "ballots-row" ∧ e.version = 1 ∧ e.critical = true) "encoding.shape"
    require (raw.body.size ≤ BallotPart.maxBytes) "row.oversize"
    let ⟨hashed⟩ ← ensure (e.bodyDigest.val = sha raw.body) "row.body-digest"
    require (withinNodes raw.body CountRow.maxNodes 1 0) "limits.exceeded"
    match bok : codec.decode ⟨16,BallotPart.maxBytes⟩ raw.body with
    | .error reason => throw reason.code
    | .ok b =>
      let ⟨id⟩ ← ensure (e.id.val = sha (message code b)) "row.id"
      let ⟨projectionOK⟩ ← ensure (project b e.publicFields = true) "row.public"
      let ⟨placed⟩ ← ensure (b.unit.val = stage.unit.val ∧ b.chunk.toNat = index) "tally.input"
      match enrolled : a.canvass[b.member.toNat]? with
      | none => throw "row.signature"
      | some signer =>
        let ⟨signed⟩ ← ensure (Sig.verify (.composite ElectionLock.algorithm) signer.key.pub
          (message code b) b.signature.val context = true) "row.signature"
        require (b.ballots.val.length == rows.size) "tally.rows"
        let ⟨audited⟩ ← ensure (b.ballots.val.map Opened.auditId = rows.toList.map (auditId code stage.unit))
          "tally.audit-id"
        return ⟨e,b,signer,(LogEntry.decode_ok eok).1,codec.encode_of_decode bok,kind,id,hashed,
          projection projectionOK,placed,enrolled,signed,rows,located,audited⟩

/-- The incoming authority roster and integer final stage are independently
    supplied. Bound all ciphertext bytes before computing their audit hashes. -/
def verifyChunk (a : Authorities.Block) (code : Digest) (stage : OpenRow.SuppliedStage)
    (index : Nat) (raw : Attachment) : Check (Signed a code stage index raw) := do
  Authorities.validate a
  match located : stage.chunks[index]? with
  | none => throw "tally.rows"
  | some rows =>
    let _ ← boundedColumns rows (CountRow.maxBytes / 1024)
    checkRows a code stage index raw rows located

/-- Require one signed body at every chunk position. Return the statements to
    callers that separately check the decryption and the later count. -/
def verify (a : Authorities.Block) (code : Digest) (stage : OpenRow.SuppliedStage)
    (attachments : Array Attachment) : Check (Array Body) := do
  Authorities.validate a
  require (!stage.chunks.isEmpty && attachments.size == stage.chunks.size) "tally.rows"
  require (stage.chunks.size ≤ CountRow.maxBytes / 1024) "limits.exceeded"
  let mut columns := CountRow.maxBytes / 1024
  let mut bytes := CountRow.maxBytes
  let mut out := #[]
  for h : i in [:attachments.size] do
    let raw := attachments[i]
    let cost := raw.entry.size + raw.body.size
    require (cost ≤ bytes) "limits.exceeded"
    bytes := bytes - cost
    match located : stage.chunks[i]? with
    | none => throw "tally.rows"
    | some rows =>
      columns ← boundedColumns rows columns
      out := out.push (← checkRows a code stage i raw rows located).body
  return out

theorem Signed.audit_at {a code stage index raw} (h : Signed a code stage index raw)
    {i : Nat} {ballot : Opened} {row : WriteInOpening.Row}
    (atBallot : h.body.ballots.val[i]? = some ballot) (atRow : h.rows[i]? = some row) :
    ballot.auditId = auditId code stage.unit row := by
  have eq := congrArg (fun xs : List Digest => xs[i]?) h.audited
  simpa [List.getElem?_map, atBallot, atRow] using eq

end SafeVote.Format2.BallotsRow
