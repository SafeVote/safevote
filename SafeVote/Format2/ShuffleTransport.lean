import SafeVote.Format2.ShuffleCapacity
import SafeVote.Log.Stream

/-! Candidate transport for one integer shuffle proof. The caller supplies
    authenticated dimensions and a commitment to the ordered file chunks,
    and bounds each read before allocating its buffer. The file has the
    nine-field canonical CBOR layout from ShuffleProof. Point membership,
    scalar ranges and the shuffle equations require separate verification. -/
namespace SafeVote.Format2.ShuffleTransport
open Profile

def chunkBytes : Nat := 1024 * 1024
def chunkCount (bytes : Nat) := (bytes + chunkBytes - 1) / chunkBytes

structure Chunk where
  index : Nat
  bytes : Bytes

/-- A repeated canonical header, each occurrence followed by a fixed number
    of opaque payload bytes. The file needs a constant number of runs. -/
private structure Run where
  count : Nat
  header : Bytes
  payload : Nat

private def array (n : Nat) : Run := ⟨1, Cbor.head 4 n, 0⟩
private def items (n width : Nat) : Run := ⟨n, Cbor.head 2 width, width⟩

private def layout (n w : Nat) : List Run :=
  [array 9, array n, items n 512, array n, items n 512, items 4 32,
   array w, items w 32, array n, items n 32, array n, items n 32]

private def Run.stride (r : Run) := r.header.size + r.payload

def layoutBytes (n w : Nat) := ((layout n w).map (fun r => r.count * r.stride)).sum

theorem layout_size (n w : Nat) : layoutBytes n w = ShuffleCapacity.proofBytes n w := by
  unfold layoutBytes
  simp only [layout, array, items, Run.stride, List.map_cons, List.map_nil, List.sum_cons,
    List.sum_nil, Nat.one_mul, Nat.add_zero, ShuffleCapacity.proofBytes, ShuffleCapacity.arrayHeadBytes]
  have a : (Cbor.head 4 9).size = 1 := rfl
  have b : (Cbor.head 2 32).size = 2 := rfl
  have c : (Cbor.head 2 512).size = 3 := rfl
  rw [a,b,c]
  omega

/-- Visit the fields intersecting this interval without expanding the layout. -/
private def visitFields [Monad m] (runs : List Run) (start stop : Nat)
    (visit : Nat → Run → m Unit) : m Unit := do
  let mut base := 0
  for r in runs do
    let stride := r.stride
    let endPos := base + r.count * stride
    if start < endPos && base < stop then
      let first := (start - base) / stride
      let past := min r.count ((stop - base + stride - 1) / stride)
      for i in [first:past] do
        visit (base + i * stride) r
    base := endPos

/-- Check only field headers intersecting this chunk. A header split across
    chunks is compared in both pieces; a chunk can start inside any payload. -/
private def headersMatch (runs : List Run) (start : Nat) (bytes : Bytes) : Bool :=
  let stop := start + bytes.size
  (visitFields (m := Option) runs start stop fun field r => do
    let lo := max field start
    let hi := min (field + r.header.size) stop
    guard (hi ≤ lo || bytes.extract (lo-start) (hi-start) == r.header.extract (lo-field) (hi-field))
  ).isSome

/-- Visit nonempty payload slices in canonical proof order. The last flag
    marks the end of that field; headers are checked separately by digestAt. -/
def foldPayloads {α : Type} (n w index : Nat) (bytes : Bytes) (initial : α)
    (push : α → Bytes → Bool → α) : α :=
  let start := index * chunkBytes
  let stop := start + bytes.size
  (visitFields (m := StateM α) (layout n w) start stop fun field r => do
    let lo := max (field + r.header.size) start
    let hi := min (field + r.stride) stop
    if lo < hi then
      modify fun state => push state (bytes.extract (lo-start) (hi-start)) (hi == field + r.stride)
  ).run initial |>.2

private def checkChunk (runs : List Run) (total index : Nat) (chunk : Chunk) : Check Bytes := do
  let offset := index * chunkBytes
  require (chunk.index == index && offset < total) "invalid-wire"
  require (chunk.bytes.size == min chunkBytes (total - offset)) "invalid-wire"
  require (headersMatch runs offset chunk.bytes) "proof.shuffle"
  return Log.leafHash chunk.bytes

def canonicalHeaders (n w index : Nat) (bytes : Bytes) :=
  headersMatch (layout n w) (index * chunkBytes) bytes

def digestAt (n w : Nat) : Nat → Chunk → Check Bytes :=
  checkChunk (layout n w) (ShuffleCapacity.proofBytes n w)

theorem digestAt_ok {n w index chunk digest} (ok : digestAt n w index chunk = .ok digest) :
    let total := ShuffleCapacity.proofBytes n w
    chunk.index = index ∧ index * chunkBytes < total ∧
    chunk.bytes.size = min chunkBytes (total - index * chunkBytes) ∧
    canonicalHeaders n w index chunk.bytes = true ∧ digest = Log.leafHash chunk.bytes := by
  unfold digestAt checkChunk at ok
  obtain ⟨_, order, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, size, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, headers, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨idx, offset⟩ := Bool.and_eq_true_iff.mp (Checked.require_ok.mp order)
  exact ⟨beq_iff_eq.mp idx, of_decide_eq_true offset, beq_iff_eq.mp (Checked.require_ok.mp size),
    Checked.require_ok.mp headers, (Checked.pure_ok.mp ok).symm⟩

private def readLeaf [Monad m] (next : m (Option Chunk)) (inspect : Nat → Chunk → Check Bytes) :
    StateT Nat (ExceptT String m) Bytes := do
  let i ← get
  let some chunk ← liftM next | throw "invalid-wire"
  let digest ← ofExcept (inspect i chunk)
  set (i+1)
  return digest

/-- Consume the prescribed chunk count and return its computed root.
    `verify` additionally checks EOF and the externally supplied commitment. -/
def fileRoot [Monad m] (n w : Nat) (next : m (Option Chunk)) : ExceptT String m Bytes := do
  let count := chunkCount (ShuffleCapacity.proofBytes n w)
  let ((_, root), _) ← (Log.Stream.roots (readLeaf next (digestAt n w)) 0 count).run 0
  return root

/-- The root is the RFC 9162 tree of the raw chunks as leaves, in file order.
    The final read must report EOF. The accumulator retains a logarithmic
    number of subtree digests and never assembles the whole file. -/
def verify [Monad m] (n w : Nat) (expectedRoot : Digest) (next : m (Option Chunk)) :
    ExceptT String m Unit := do
  if 0 < n && n < 2^64 && 0 < w && w < 2^64 then
    let root ← fileRoot n w next
    let tail ← ExceptT.lift next
    if tail.isSome then throw "invalid-wire"
    else if root == expectedRoot.val then return ()
    else throw "row.body-digest"
  else throw "invalid-arguments"

/-- For any stateful chunk source (including a file with an explicit cursor),
    success means the ordered chunk replay finished at the pinned root and
    the following read observed EOF. -/
theorem verify_ok {σ : Type} {n w : Nat} {expected : Digest} {next : StateM σ (Option Chunk)}
    {initial final : σ} (ok : ((verify n w expected next).run.run initial) = (.ok (), final)) :
    0 < n ∧ n < 2^64 ∧ 0 < w ∧ w < 2^64 ∧ ∃ exhausted,
      (fileRoot n w next).run.run initial = (.ok expected.val, exhausted) ∧
      next.run exhausted = (none, final) := by
  unfold verify at ok
  split at ok
  · rename_i dims
    have facts : ((0 < n ∧ n < 2^64) ∧ 0 < w) ∧ w < 2^64 := by simpa using dims
    refine ⟨facts.1.1.1, facts.1.1.2, facts.1.2, facts.2, ?_⟩
    rw [ExceptT.run_bind, StateT.run_bind] at ok
    rcases replay : (fileRoot n w next).run.run initial with ⟨result,s⟩
    rw [replay] at ok
    cases result with
    | error e => cases ok
    | ok root =>
      change ((ExceptT.lift next >>= fun tail => if tail.isSome then throw "invalid-wire"
        else if root == expected.val then pure () else throw "row.body-digest") :
          ExceptT String (StateM σ) Unit).run.run s = (.ok (), final) at ok
      rw [ExceptT.run_bind_lift, StateT.run_bind] at ok
      rcases pair : next.run s with ⟨tail,t⟩
      rw [pair] at ok
      cases tail with
      | some x => cases ok
      | none =>
        by_cases eq : root = expected.val
        · subst root
          simp only [↓reduceIte, beq_self_eq_true] at ok
          have endState : t = final := (Prod.mk.inj ok).2
          exact ⟨s, rfl, by simpa [endState] using pair⟩
        · simp [eq] at ok
          cases ok
  · cases ok

end SafeVote.Format2.ShuffleTransport
