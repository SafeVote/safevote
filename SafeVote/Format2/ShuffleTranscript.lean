import SafeVote.Format2.ShuffleCommitments
import SafeVote.Format2.ReadyBase
import SafeVote.Sig.Sha256Prefix
import SafeVote.Cbor.Encoding

/-! Draft integer TW transcript. Both lists enter each suite hash in full.
    These small-workload limits apply to the local verifier. -/
namespace SafeVote.Format2.ShuffleTranscript
open Profile Cbor

abbrev Rows := List (List (Bytes × Bytes))

structure Context where
  code : Digest
  root : Digest
  unit : Digest
  stage : UInt64
  mixer : UInt64
  input : Digest
  key : Bytes

def Context.fields (c : Context) : List Value :=
  [.bytes c.code.val,.bytes c.root.val,.bytes c.unit.val,.uint c.stage,.uint c.mixer]

/-- Both suites use the same domain and canonical statement fields. -/
def generatorInput (c : Context) (i : Nat) : Bytes :=
  "sv2/mix-generator\x00".toUTF8 ++ Cbor.encode (.array (c.fields ++ [.uint i.toUInt64]))

def generatorAt (c : Context) (i : Nat) : Check Nat :=
  ReadyBase.hashToGroupUsing PublicProof.chainMember PublicProof.chainMember_eq
    (ContestProof.digest (generatorInput c i))

/-- Choosing the fixed subgroup addition chain preserves every generator and refusal. -/
theorem generatorAt_eq (c : Context) (i : Nat) :
    generatorAt c i = ReadyBase.hashToGroup (ContestProof.digest (generatorInput c i)) := by
  unfold generatorAt ReadyBase.hashToGroup
  simp only [ReadyBase.hashToGroupUsing, PublicProof.chainMember_eq]

/-- Derive generators in transcript order. The ordered set checks exact encoded
points for duplicates in logarithmic time per insertion. -/
def generatorsWithin (limit : Nat) (c : Context) (n : Nat) : Check (List Bytes) := do
  require (n ≤ limit) "limits.exceeded"
  let mut seen : Std.TreeSet Bytes := {}
  let mut out := #[]
  for i in [:n+1] do
    let h ← generatorAt c i
    let b := point h
    let (duplicate, newer) := seen.containsThenInsert b
    require (h != g && !duplicate) "proof.shuffle"
    seen := newer
    out := out.push b
  return out.toList

def generatorsFor (c : Context) (n : Nat) := generatorsWithin 64 c n

def vector (xs : List Bytes) := Value.array (xs.map Value.bytes)
private def matrix (rows : Rows) := Value.array (rows.map fun row =>
  .array (row.map fun (a,b) => .array [.bytes a,.bytes b]))

def statement (c : Context) (gs : List Bytes) (prior next : Rows) : Value :=
  .array (c.fields ++ [.bytes c.input.val,.text "tw-rows",.bytes c.key,
    vector gs,matrix prior,matrix next])

private def batchPrefix (s p : Value) : Bytes :=
  p.write (s.write (writeHead "sv2/mix-batch\x00".toUTF8 4 3))

/-- Absorb the common transcript once. Each row resumes the saved SHA-256
state with just its canonical CBOR index and final padding. -/
def batchFor (s : Value) (proof : ShuffleProof.Body) : List Nat :=
  let cached := Sig.Sha256Prefix.prepareMany (batchPrefix s (vector proof.permutation))
  (List.range proof.permutation.length).map fun i =>
    num (Sig.Sha256Prefix.finishMany cached (Cbor.encode (.uint i.toUInt64))) % q

/-- Batch entries are exactly the suite challenges of the canonical, complete
three-field transcripts, including index encodings that exceed a single byte. -/
theorem batchFor_exact (s : Value) (proof : ShuffleProof.Body) :
    batchFor s proof = (List.range proof.permutation.length).map fun i =>
      int4096.challenge ("sv2/mix-batch\x00".toUTF8 ++
        Cbor.encode (.array [s, vector proof.permutation, .uint i.toUInt64])) := by
  unfold batchFor
  apply List.map_congr_left
  intro i _
  rw [Sig.Sha256Prefix.finishMany_prepareMany]
  change num (sha _) % q = num (sha _) % q
  congr 3
  simp [batchPrefix, Value.write_eq, writeHead_eq, encode_array, encodeAll_cons,
    encodeAll_nil, ByteArray.append_assoc]

def challengeFor (s : Value) (proof : ShuffleProof.Body) (t : Value) : Nat :=
  int4096.challenge ("sv2/mix\x00".toUTF8 ++
    Cbor.encode (.array [s,vector proof.permutation,vector proof.chain,t]))

private def validPoint (b : Bytes) := b.size == 512 && PublicProof.publicMember (num b)

def bounded (prior next : Rows) : Check (Nat × Nat) := do
  let row :: _ := prior | throw "proof.shuffle"
  let n := (prior.take 65).length
  let w := (row.take 257).length
  require (n ≤ 64 && n*w ≤ 256) "limits.exceeded"
  require (w > 0 && (next.take (n+1)).length == n &&
    (prior ++ next).all (fun xs => (xs.take (w+1)).length == w)) "proof.shuffle"
  return (n,w)

structure Verified (ctx : Context) (prior next : Rows) (raw : Bytes) where
  n : Nat
  w : Nat
  sized : bounded prior next = .ok (n,w)
  proof : ShuffleProof.Body
  decoded : ShuffleProof.read n w raw = .ok proof
  generators : List Bytes
  derived : generatorsFor ctx n = .ok generators
  batch : List Nat
  batched : batchFor (statement ctx generators prior next) proof = batch
  commitments : Value
  reconstructed : ShuffleCommitments.reconstruct prior next ctx.key generators proof batch =
    .ok commitments
  challenge : Nat
  computed : challengeFor (statement ctx generators prior next) proof commitments = challenge
  matching : num proof.challenge = challenge

/-- A checked transcript fixes the proof bytes and reconstructs the same
full-width challenge using the submitted matrices and derived generators. -/
theorem Verified.exact {ctx prior next raw} (v : Verified ctx prior next raw) :
    raw = ShuffleProof.encode v.proof ∧
    ShuffleProof.Valid v.n v.w v.proof ∧
    num v.proof.challenge =
      challengeFor (statement ctx v.generators prior next) v.proof v.commitments := by
  have ok := ShuffleProof.read_ok v.decoded
  exact ⟨ok.1,ok.2.2,v.matching.trans v.computed.symm⟩

private def witness {α : Type} (result : Check α) : Check {x // result = .ok x} :=
  match result with
  | .error why => .error why
  | .ok x => .ok ⟨x,rfl⟩

def verify (ctx : Context) (prior next : Rows) (raw : Bytes) :
    Check (Verified ctx prior next raw) := do
  let ⟨(n,w),sized⟩ ← witness (bounded prior next)
  require (ctx.mixer > 0 && validPoint ctx.key && num ctx.key != 1) "proof.shuffle"
  let ⟨proof,decoded⟩ ← witness (ShuffleProof.read n w raw)
  require ((prior ++ next).all fun row => row.all fun (a,b) => validPoint a && validPoint b)
    "proof.shuffle"
  let ⟨gs,derived⟩ ← witness (generatorsFor ctx n)
  let s := statement ctx gs prior next
  let batch := batchFor s proof
  let ⟨t,reconstructed⟩ ← witness (ShuffleCommitments.reconstruct prior next ctx.key gs proof batch)
  let challenge := challengeFor s proof t
  if same : num proof.challenge = challenge then
    return ⟨n,w,sized,proof,decoded,gs,derived,batch,rfl,t,reconstructed,challenge,rfl,same⟩
  throw "proof.shuffle"

end SafeVote.Format2.ShuffleTranscript
