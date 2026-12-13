import SafeVote.Format2.ShuffleTranscript
import SafeVote.Sig.Sha256Prefix

/-! Canonical TW transcripts hashed in input order. The byte encodings of
matrix rows, generators and commitments are consumed before the next item. -/
namespace SafeVote.Format2.ShuffleHash
open Profile Cbor Sig.Sha256Prefix

private def feedItems (state : Blocks) (xs : List α) (value : α → Value) : Blocks :=
  xs.foldl (fun s x => s.feed (encode (value x))) state

private theorem feedItems_exact (bs : Bytes) (xs : List α) (value : α → Value) :
    feedItems (prepareMany bs) xs value = prepareMany (bs ++ encodeAll (xs.map value)) := by
  induction xs generalizing bs with
  | nil => simp [feedItems, encodeAll_nil]
  | cons x xs ih =>
    change feedItems ((prepareMany bs).feed _) xs value = _
    rw [feed_prepareMany, ih]
    simp [encodeAll_cons, ByteArray.append_assoc]

private def feedArray (state : Blocks) (xs : List α) (value : α → Value) : Blocks :=
  feedItems (state.feed (head 4 xs.length)) xs value

private theorem feedArray_exact (bs : Bytes) (xs : List α) (value : α → Value) :
    feedArray (prepareMany bs) xs value =
      prepareMany (bs ++ encode (.array (xs.map value))) := by
  simp [feedArray, feed_prepareMany, feedItems_exact, encode_array, ByteArray.append_assoc]

private def row (xs : List (Bytes × Bytes)) : Value :=
  .array (xs.map fun (a,b) => .array [.bytes a,.bytes b])

private def statementState (start : Blocks) (c : ShuffleTranscript.Context) (gs : List Bytes)
    (prior next : ShuffleTranscript.Rows) : Blocks :=
  let s := start.feed (head 4 11)
  let s := feedItems s (c.fields ++ [.bytes c.input.val,.text "tw-rows",.bytes c.key]) id
  let s := feedArray s gs Value.bytes
  let s := feedArray s prior row
  feedArray s next row

private theorem statementState_exact (bs : Bytes) (c : ShuffleTranscript.Context) (gs : List Bytes)
    (prior next : ShuffleTranscript.Rows) :
    statementState (prepareMany bs) c gs prior next =
      prepareMany (bs ++ encode (ShuffleTranscript.statement c gs prior next)) := by
  simp only [statementState, feed_prepareMany, feedItems_exact, feedArray_exact]
  change _ = prepareMany (bs ++ encode (.array (c.fields ++
    [.bytes c.input.val,.text "tw-rows",.bytes c.key,.array (gs.map Value.bytes),
      .array (prior.map row),.array (next.map row)])))
  simp [ShuffleTranscript.Context.fields, encode_array, encodeAll_cons, encodeAll_nil,
    ByteArray.append_assoc]

/-- The common byte prefix is compressed once. A row's index is the only input
that changes between batch weights. -/
def batchFor (c : ShuffleTranscript.Context) (gs : List Bytes) (prior next : ShuffleTranscript.Rows)
    (proof : ShuffleProof.Body) : List Nat :=
  let s := prepareMany (writeHead "sv2/mix-batch\x00".toUTF8 4 3)
  let cached := feedArray (statementState s c gs prior next) proof.permutation Value.bytes
  (List.range proof.permutation.length).map fun i =>
    num (finishMany cached (encode (.uint i.toUInt64))) % q

theorem batchFor_exact (c : ShuffleTranscript.Context) (gs : List Bytes)
    (prior next : ShuffleTranscript.Rows) (proof : ShuffleProof.Body) :
    batchFor c gs prior next proof =
      ShuffleTranscript.batchFor (ShuffleTranscript.statement c gs prior next) proof := by
  rw [ShuffleTranscript.batchFor_exact]
  unfold batchFor
  dsimp only
  rw [statementState_exact, feedArray_exact]
  apply List.map_congr_left
  intro i _
  rw [finishMany_prepareMany]
  change num (sha _) % q = num (sha _) % q
  congr 3
  simp [writeHead_eq, encode_array, encodeAll_cons, encodeAll_nil, ByteArray.append_assoc]
  change _ = encode (.array (proof.permutation.map Value.bytes)) ++ encode (.uint i.toUInt64)
  simp [encode_array, ByteArray.append_assoc]

mutual
private def feedValue (s : Blocks) : Value → Blocks
  | .array xs => feedValues (s.feed (head 4 xs.length)) xs
  | .bytes b => s.feed (encode (.bytes b))
  | .text t => s.feed (encode (.text t))
  | .uint n => s.feed (encode (.uint n))
private def feedValues (s : Blocks) : List Value → Blocks
  | [] => s
  | x :: xs => feedValues (feedValue s x) xs
end

mutual
private theorem feedValue_exact (b : Bytes) : ∀ v : Value,
    feedValue (prepareMany b) v = prepareMany (b ++ encode v)
  | .bytes _ | .text _ | .uint _ => feed_prepareMany _ _
  | .array xs => by
    simp only [feedValue, feed_prepareMany, feedValues_exact, encode_array, ByteArray.append_assoc]
private theorem feedValues_exact (b : Bytes) : ∀ xs : List Value,
    feedValues (prepareMany b) xs = prepareMany (b ++ encodeAll xs)
  | [] => by simp [feedValues, encodeAll_nil]
  | x :: xs => by
    simp only [feedValues, feedValue_exact, feedValues_exact, encodeAll_cons, ByteArray.append_assoc]
end

def challengeFor (c : ShuffleTranscript.Context) (gs : List Bytes)
    (prior next : ShuffleTranscript.Rows) (proof : ShuffleProof.Body) (t : Value) : Nat :=
  let s := prepareMany (writeHead "sv2/mix\x00".toUTF8 4 4)
  let s := feedArray (statementState s c gs prior next) proof.permutation Value.bytes
  let s := feedArray s proof.chain Value.bytes
  num (finishMany (feedValue s t) .empty) % q

theorem challengeFor_exact (c : ShuffleTranscript.Context) (gs : List Bytes)
    (prior next : ShuffleTranscript.Rows) (proof : ShuffleProof.Body) (t : Value) :
    challengeFor c gs prior next proof t =
      ShuffleTranscript.challengeFor (ShuffleTranscript.statement c gs prior next) proof t := by
  unfold challengeFor ShuffleTranscript.challengeFor
  dsimp only
  rw [statementState_exact, feedArray_exact, feedArray_exact, feedValue_exact, finishMany_prepareMany]
  change num (sha _) % q = num (sha _) % q
  congr 3
  simp [writeHead_eq, encode_array, encodeAll_cons, encodeAll_nil, ByteArray.append_assoc]
  change _ = encode (.array (proof.permutation.map Value.bytes)) ++
    (encode (.array (proof.chain.map Value.bytes)) ++ encode t)
  simp [encode_array, ByteArray.append_assoc]

end SafeVote.Format2.ShuffleHash
