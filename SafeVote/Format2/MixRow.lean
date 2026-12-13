import SafeVote.Format2.OpenRow

/-! Authenticated integer mix attachments (§10.2). This checks the signed
    envelopes and ordered output, leaving the proof bytes for the shuffle
    verifier. A signed stage alone cannot authorize an opening or a tally. -/
namespace SafeVote.Format2.MixRow
open Cbor Profile

structure Body where
  unit : Digest
  stage : UInt64
  mixer : UInt64
  input : Digest
  chunks : OpenRow.Digests
  proof : Close.Field
  signature : Close.Field

def codec : Codec Body :=
  (Codec.record (.field (.bytes 32) (.field .uint64 (.field .uint64 (.field (.bytes 32)
    (.field (.list (.bytes 32) 1 headerLimit) (.field (.bytesUpTo headerLimit)
      (.field (.bytesUpTo headerLimit) .nil)))))))).iso
    (fun (u,s,m,i,ds,p,sig,()) => ⟨u,s,m,i,ds,p,sig⟩)
    (fun b => (b.unit,b.stage,b.mixer,b.input,b.chunks,b.proof,b.signature,()))

def fields (b : Body) : List Value :=
  [.bytes b.unit.val, .uint b.stage, .uint b.mixer, .bytes b.input.val,
   .array (b.chunks.val.map fun d => .bytes d.val), .bytes b.proof.val]

def message (code : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode
    (.array [.bytes code.val, .text "mix-row", .uint 1, .array (fields b)])

theorem body_fields (b : Body) :
    codec.enc b = .array (fields b ++ [.bytes b.signature.val]) := rfl

def firstInput (code unit : Digest) (trackers : List Digest) : Digest :=
  ⟨sha ("sv2/mix-input".toUTF8.push 0 ++ Cbor.encode
    (.array [.bytes code.val, .bytes unit.val, .array (trackers.map fun t => .bytes t.val)])),
    Log.sha_size _⟩

private def parse (code : Digest) (raw : OpenRow.Attachment) : Check (LogEntry × Body) := do
  let e ← LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw.entry
  require (e.rowType.val == "mix-row" && e.version == 1 && e.critical) "encoding.shape"
  require (raw.body.size ≤ headerLimit) "row.oversize"
  require (e.bodyDigest.val == sha raw.body) "row.body-digest"
  require (withinNodes raw.body (headerLimit / 32 + 10) 1 0) "limits.exceeded"
  let b ← (codec.decode ⟨16,headerLimit⟩ raw.body).mapError (·.code)
  require (e.id.val == sha (message code b)) "row.id"
  let [.bytes u, .uint s, .uint m] := e.publicFields | throw "row.public"
  require (u == b.unit.val && s == b.stage && m == b.mixer) "row.public"
  return (e,b)

def context := "sv2/mldsa65-p384/mix-row".toUTF8

/-- The guardian signing rule is common to both versions. The signed message
contains the version and the statement for that version. -/
structure Signer (a : Authorities.Block) (mixer : UInt64) (msg signature : Bytes) where
  guardian : Authorities.Guardian
  positive : 0 < mixer
  enrolled : a.guardians[mixer.toNat - 1]? = some guardian
  index : guardian.index = mixer
  signed : Sig.verify (.composite ElectionLock.algorithm) guardian.key.pub msg signature context = true

def authorize (a : Authorities.Block) (mixer : UInt64) (msg signature : Bytes) :
    Check (Signer a mixer msg signature) := do
  if pos : 0 < mixer then
    match enrolled : a.guardians[mixer.toNat - 1]? with
    | none => throw "row.signature"
    | some guardian =>
      if idx : guardian.index = mixer then
        if sig : Sig.verify (.composite ElectionLock.algorithm) guardian.key.pub
            msg signature context = true then
          return ⟨guardian,pos,enrolled,idx,sig⟩
  throw "row.signature"

structure Signed (a : Authorities.Block) (code : Digest) (raw : OpenRow.Attachment) where
  entry : LogEntry
  body : Body
  parsed : parse code raw = .ok (entry,body)
  signer : Signer a body.mixer (message code body) body.signature.val

def authenticate (a : Authorities.Block) (code : Digest) (raw : OpenRow.Attachment) :
    Check (Signed a code raw) := do
  match parsed : parse code raw with
  | .error reason => throw reason
  | .ok (e,b) => return ⟨e,b,parsed,← authorize a b.mixer (message code b) b.signature.val⟩

private def column : Value → Check (Bytes × Bytes)
  | .array [.bytes a,.bytes b] => do
    require (a.size == 512 && b.size == 512 &&
      PublicProof.publicMember (num a) && PublicProof.publicMember (num b)) "suite.element"
    return (a,b)
  | _ => throw "encoding.shape"

/-- Check one complete, ordered CBOR chunk against the digest from the signed
stage. Each row has the specified width and each coordinate is an integer
suite subgroup element. The remaining row budget bounds the chunk. -/
def outputChunk (width remaining : Nat) (digest : Digest) (chunk : Bytes) :
    Check (Array WriteInOpening.Row) := do
  require (chunk.size ≤ BallotPart.maxBytes) "row.oversize"
  require (sha chunk == digest.val) "row.body-digest"
  require (withinNodes chunk (4 * (chunk.size / 1024) + 1) 1 0) "limits.exceeded"
  let .ok (.array rows) := Cbor.decode ⟨16,BallotPart.maxBytes⟩ chunk | throw "encoding.shape"
  require (!rows.isEmpty && rows.length ≤ remaining) "tally.input"
  let mut decoded := #[]
  for row in rows do
    let .array cols := row | throw "encoding.shape"
    require (cols.length == width) "tally.input"
    decoded := decoded.push (← cols.mapM column).toArray
  return decoded

theorem outputChunk_pinned {width remaining digest chunk rows}
    (ok : outputChunk width remaining digest chunk = .ok rows) :
    chunk.size ≤ BallotPart.maxBytes ∧ sha chunk = digest.val := by
  unfold outputChunk at ok
  obtain ⟨_, size, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, hashed, _⟩ := Checked.bind_ok.mp ok
  exact ⟨of_decide_eq_true (Checked.require_ok.mp size), beq_iff_eq.mp (Checked.require_ok.mp hashed)⟩

private def output (width count : Nat) (digests : List Digest) (chunks : Array Bytes) :
    Check (Array (Array WriteInOpening.Row)) := do
  require (digests.length == chunks.size) "row.missing"
  let mut remaining := count
  let mut result := #[]
  for digest in digests, chunk in chunks do
    let decoded ← outputChunk width remaining digest chunk
    remaining := remaining - decoded.size
    result := result.push decoded
  require (remaining == 0) "tally.input"
  return result

/-- The caller supplies the unit layout and ordered trackers from the counted
    inventory. Each returned output still requires a proof of permutation and
    re-encryption against its predecessor. -/
structure Stage where
  mixer : UInt64
  proof : Bytes
  output : OpenRow.SuppliedStage

def readSignedStages (a : Authorities.Block) (code unit : Digest) (trackers : List Digest)
    (width : Nat) (raw : List OpenRow.Attachment) : Check (Array Stage) := do
  require (a.guardians.length ≤ 64 && (raw.take 65).length ≤ a.guardians.length &&
    raw.length ≥ a.threshold.toNat && !raw.isEmpty) "tally.mixers"
  require (width > 0 && !trackers.isEmpty) "tally.input"
  -- The two fixed-width group elements alone take 1,024 bytes per column.
  -- Bound the tracker array before constructing the stage-zero hash input.
  let maxRows := CountRow.maxBytes / (1024 * width)
  let count := (trackers.take (maxRows + 1)).length
  require (count ≤ maxRows) "limits.exceeded"
  require (OpenRow.fits raw) "limits.exceeded"
  let mut prior := firstInput code unit trackers
  let mut stages : Array Stage := #[]
  for item in raw do
    let signed ← authenticate a code item
    let b := signed.body
    require (b.unit.val == unit.val) "tally.unit"
    require (b.stage.toNat == stages.size && b.input.val == prior.val) "tally.input"
    require (!stages.any fun s => s.mixer == b.mixer) "tally.mixers"
    let chunks ← output width count b.chunks.val item.chunks
    prior := signed.entry.id
    stages := stages.push ⟨b.mixer,b.proof.val,⟨unit,prior,chunks⟩⟩
  return stages

end SafeVote.Format2.MixRow
