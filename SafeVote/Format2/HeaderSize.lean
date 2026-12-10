import SafeVote.Format2.BallotHeader

namespace SafeVote.Format2.BallotHeader
open Cbor

private theorem head_bound (major n : Nat) : (head major n).size ≤ 9 := by
  rw [size_head]
  unfold tailOf
  split
  · decide
  · rw [size_digits]
    unfold width
    repeat' split
    all_goals decide

private theorem token_bound (t : Token) : (encode (.text t.val)).size ≤ 73 := by
  have valid := t.property
  simp only [isToken, Bool.and_eq_true, decide_eq_true_eq] at valid
  rw [encode_text, ByteArray.size_append]
  exact Nat.add_le_add (head_bound _ _) valid.1.2

private def referenceValue (r : Token × Digest) : Value :=
  .array [.text r.1.val, .bytes r.2.val]

private theorem reference_bound (r : Token × Digest) : (encode (referenceValue r)).size ≤ 123 := by
  simp only [referenceValue, encode_array, List.length_cons, List.length_nil, Nat.reduceAdd, encodeAll_cons,
    encodeAll_nil, encode_bytes, ByteArray.size_append, ByteArray.size_empty, r.2.property]
  have := head_bound 4 2
  have := head_bound 2 32
  have := token_bound r.1
  omega

private theorem references_bound (xs : List (Token × Digest)) :
    (encodeAll (xs.map referenceValue)).size ≤ 123 * xs.length := by
  induction xs with
  | nil => simp [encodeAll_nil]
  | cons r rs ih =>
    rw [List.map_cons, encodeAll_cons, ByteArray.size_append, List.length_cons]
    have := reference_bound r
    omega

/-- Each reference costs at most 123 bytes including both CBOR heads and
    the array wrapper. The remaining fields cost at most 224 bytes plus
    the signature payload, allowing nine bytes for every CBOR head. -/
theorem encoded_size_le (h : BallotHeader) :
    (codec.encode h).size ≤ 224 + 123 * h.parts.val.length + h.signature.val.size := by
  change (encode (.array [.array [.text "public", .bytes h.handle.val],
    .bytes h.credentialId.val, .uint h.state, .uint h.revision, .text h.styleId.val,
    .array (h.parts.val.map referenceValue), .bytes h.signature.val])).size ≤ _
  have tag : (encode (.text "public")).size ≤ 15 := by
    rw [encode_text, ByteArray.size_append]
    exact Nat.add_le_add (head_bound _ _) (by decide : "public".toUTF8.size ≤ 6)
  simp only [encode_array, List.length_cons, List.length_nil, Nat.reduceAdd, List.length_map, encodeAll_cons,
    encodeAll_nil, encode_bytes, encode_uint, ByteArray.size_append, ByteArray.size_empty,
    h.handle.property, h.credentialId.property]
  have := head_bound 4 7
  have := head_bound 4 2
  have := head_bound 2 32
  have := head_bound 0 h.state.toNat
  have := head_bound 0 h.revision.toNat
  have := token_bound h.styleId
  have := head_bound 4 h.parts.val.length
  have := references_bound h.parts.val
  have := head_bound 2 h.signature.val.size
  omega

theorem signature_fits (h : BallotHeader) (sig : h.signature.val.size ≤ 65536)
    (count : h.parts.val.length ≤ 2048) : (codec.encode h).size ≤ headerLimit := by
  have := encoded_size_le h
  unfold headerLimit
  omega

theorem unsigned_fits (h : BallotHeader) (blank : h.signature.val = ByteArray.empty)
    (count : h.parts.val.length ≤ 2048) : (codec.encode h).size ≤ headerLimit :=
  signature_fits h (by simp [blank]) count

end SafeVote.Format2.BallotHeader
