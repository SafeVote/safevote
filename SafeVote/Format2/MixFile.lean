import SafeVote.Format2.ShuffleChain
import SafeVote.Format2.ShuffleCapacity

/-! A critical version 2 mix statement commits to a detached proof file.
The caller supplies the counted tracker order and matrix width. The normal
version 1 reader continues to require an inline proof. -/
namespace SafeVote.Format2.MixFile
open Cbor Profile

structure Descriptor where
  count : UInt64
  width : UInt64
  length : UInt64
  root : Digest

def descriptor : Codec Descriptor :=
  (Codec.record (.field .uint64 (.field .uint64 (.field .uint64 (.field (.bytes 32) .nil))))).iso
    (fun (n,w,l,r,()) => ⟨n,w,l,r⟩)
    (fun d => (d.count,d.width,d.length,d.root,()))

structure Body where
  unit : Digest
  stage : UInt64
  mixer : UInt64
  input : Digest
  chunks : OpenRow.Digests
  file : Descriptor
  signature : Close.Field

def codec : Codec Body :=
  (Codec.record (.field (.bytes 32) (.field .uint64 (.field .uint64 (.field (.bytes 32)
    (.field (.list (.bytes 32) 1 headerLimit) (.field descriptor
      (.field (.bytesUpTo headerLimit) .nil)))))))).iso
    (fun (u,s,m,i,ds,f,sig,()) => ⟨u,s,m,i,ds,f,sig⟩)
    (fun b => (b.unit,b.stage,b.mixer,b.input,b.chunks,b.file,b.signature,()))

def projection (b : Body) : List Value :=
  [.bytes b.unit.val, .uint b.stage, .uint b.mixer]

def fields (b : Body) : List Value :=
  projection b ++ [.bytes b.input.val, .array (b.chunks.val.map fun d => .bytes d.val),
    descriptor.enc b.file]

theorem body_fields (b : Body) :
    codec.enc b = .array (fields b ++ [.bytes b.signature.val]) := rfl

def message (code : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode
    (.array [.bytes code.val,.text "mix-row",.uint 2,.array (fields b)])

def bounds (n w : Nat) : Bool :=
  0 < n && n ≤ 50000 && 0 < w && w ≤ 256 && n*w ≤ 250000

structure Stage where
  entry : LogEntry
  body : Body

/-- A typed statement about the exact transmitted bytes. In particular the
proof length is computed independently of the length supplied by the mixer. -/
structure Signed (a : Authorities.Block) (code : Digest) (n w : Nat)
    (row : TallyLog.Row) (s : Stage) : Prop where
  entry : row.raw = LogEntry.codec.encode s.entry
  body : row.body = codec.encode s.body
  critical : s.entry.rowType.val = "mix-row" ∧ s.entry.version = 2 ∧ s.entry.critical = true
  projected : s.entry.publicFields = projection s.body
  digest : s.entry.bodyDigest.val = sha row.body
  id : s.entry.id.val = sha (message code s.body)
  dimensions : s.body.file.count.toNat = n ∧ s.body.file.width.toNat = w
  length : s.body.file.length.toNat = ShuffleCapacity.proofBytes n w
  signed : Nonempty (MixRow.Signer a s.body.mixer (message code s.body) s.body.signature.val)

def authenticate (a : Authorities.Block) (code : Digest) (n w : Nat) (row : TallyLog.Row) :
    Check {s : Stage // Signed a code n w row s} := do
  require (bounds n w) "limits.exceeded"
  let ⟨e,decoded⟩ ← OpenRow.witness (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw)
  if critical : e.rowType.val = "mix-row" ∧ e.version = 2 ∧ e.critical = true then
    require (row.body.size ≤ headerLimit) "row.oversize"
    if digest : e.bodyDigest.val = sha row.body then
      -- One header node, four fixed fields, one array of at most n chunk
      -- digests, five descriptor nodes and one signature.
      require (withinNodes row.body (n + 12) 1 0) "limits.exceeded"
      match read : codec.decode ⟨16,headerLimit⟩ row.body with
      | .error reason => throw reason.code
      | .ok b =>
        if ident : e.id.val = sha (message code b) then
          match view : e.publicFields with
          | [.bytes u,.uint i,.uint m] =>
            if same : u = b.unit.val ∧ i = b.stage ∧ m = b.mixer then
              require (b.chunks.val.length ≤ n) "tally.input"
              if dims : b.file.count.toNat = n ∧ b.file.width.toNat = w then
                if size : b.file.length.toNat = ShuffleCapacity.proofBytes n w then
                  let signer ← MixRow.authorize a b.mixer (message code b) b.signature.val
                  return ⟨⟨e,b⟩,(LogEntry.decode_ok decoded).1,codec.encode_of_decode read,
                    critical,by simp [projection,view,same.1,same.2.1,same.2.2],digest,ident,dims,size,⟨signer⟩⟩
                throw "proof.shuffle"
              throw "tally.input"
            throw "row.public"
          | _ => throw "row.public"
        throw "row.id"
    throw "row.body-digest"
  throw "row.unknown-critical"

/-- Every stage signs its own file, the common unit, its ordinal, and
either the counted tracker commitment or the previous statement ID. -/
inductive Links (a : Authorities.Block) (code unit : Digest) (n w : Nat) :
    List UInt64 → Digest → List TallyLog.Row → List Stage → Prop where
  | nil {seen input} : Links a code unit n w seen input [] []
  | cons {seen input row rest s stages}
      (signed : Signed a code n w row s)
      (same : s.body.unit = unit)
      (position : s.body.stage.toNat = seen.length)
      (prior : s.body.input = input)
      (distinct : s.body.mixer ∉ seen)
      (tail : Links a code unit n w (s.body.mixer :: seen) s.entry.id rest stages) :
      Links a code unit n w seen input (row::rest) (s::stages)

private def walk (a : Authorities.Block) (code unit : Digest) (n w : Nat)
    (seen : List UInt64) (input : Digest) (rows : List TallyLog.Row) :
    Check {stages // Links a code unit n w seen input rows stages} :=
  match rows with
  | [] => .ok ⟨[],.nil⟩
  | row :: rest => do
    let ⟨s,signed⟩ ← authenticate a code n w row
    if same : s.body.unit = unit then
      if pos : s.body.stage.toNat = seen.length ∧ s.body.input = input then
        if fresh : s.body.mixer ∉ seen then
          let ⟨tail,links⟩ ← walk a code unit n w (s.body.mixer::seen) s.entry.id rest
          return ⟨s::tail,.cons signed same pos.1 pos.2 fresh links⟩
        throw "tally.mixers"
      throw "tally.input"
    throw "tally.unit"

structure Plan (a : Authorities.Block) (code unit : Digest) (trackers : List Digest)
    (w : Nat) (rows : List TallyLog.Row) where
  stages : List Stage
  quorum : 0 < rows.length ∧ a.threshold.toNat ≤ rows.length ∧ rows.length ≤ a.guardians.length
  links : Links a code unit trackers.length w [] (MixRow.firstInput code unit trackers) rows stages

/-- Authenticate the complete plan before reading the first attachment. -/
def prepare (a : Authorities.Block) (code unit : Digest) (trackers : List Digest)
    (w : Nat) (rows : List TallyLog.Row) : Check (Plan a code unit trackers w rows) := do
  require ((trackers.take 50001).length ≤ 50000 && bounds trackers.length w) "limits.exceeded"
  require ((a.guardians.take 65).length ≤ 64 && (rows.take 65).length ≤ 64) "tally.mixers"
  if quorum : 0 < rows.length ∧ a.threshold.toNat ≤ rows.length ∧ rows.length ≤ a.guardians.length then
    let ⟨stages,links⟩ ← walk a code unit trackers.length w [] (MixRow.firstInput code unit trackers) rows
    return ⟨stages,quorum,links⟩
  throw "tally.mixers"

theorem Links.length {a code unit n w seen input rows stages}
    (links : Links a code unit n w seen input rows stages) : stages.length = rows.length := by
  induction links with
  | nil => rfl
  | cons _ _ _ _ _ _ ih => exact congrArg Nat.succ ih

theorem Links.distinct {a code unit n w seen input rows stages}
    (links : Links a code unit n w seen input rows stages) (unique : seen.Nodup) :
    ((stages.map (fun s => s.body.mixer)).reverse ++ seen).Nodup := by
  induction links with
  | nil => exact unique
  | cons _ _ _ _ fresh _ ih =>
    simpa only [List.map_cons, List.reverse_cons, List.append_assoc, List.singleton_append]
      using ih (List.nodup_cons.mpr ⟨fresh,unique⟩)

theorem Plan.unique {a code unit trackers w rows} (p : Plan a code unit trackers w rows) :
    (p.stages.map (fun s => s.body.mixer)).Nodup := by
  apply (List.reverse_perm _).nodup_iff.mp
  simpa using p.links.distinct (by simp)

theorem Plan.threshold {a code unit trackers w rows} (p : Plan a code unit trackers w rows) :
    0 < p.stages.length ∧ a.threshold.toNat ≤ p.stages.length ∧ p.stages.length ≤ a.guardians.length := by
  rw [p.links.length]
  exact p.quorum

end SafeVote.Format2.MixFile
