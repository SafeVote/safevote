import SafeVote.Cbor.Head

/-! # The encoding of each kind of value

`Value.write` appends to a buffer so that the executable never copies an
encoding twice. These equations give the encoding of each kind of value as a
head followed by its content, which is the form the decoder proofs use. -/

namespace SafeVote.Cbor

mutual
theorem Value.write_eq : ∀ (v : Value) (acc : ByteArray), v.write acc = acc ++ encode v
  | .uint n, acc => by
    simp only [encode, Value.write, writeHead_eq, ByteArray.empty_append]
  | .bytes b, acc => by
    simp only [encode, Value.write, writeHead_eq, ByteArray.empty_append, ByteArray.append_assoc]
  | .text s, acc => by
    simp only [encode, Value.write, writeHead_eq, ByteArray.empty_append, ByteArray.append_assoc]
  | .array items, acc => by
    simp only [encode, Value.write]
    rw [writeAll_eq items, writeAll_eq items (writeHead _ _ _), writeHead_eq, writeHead_eq,
      ByteArray.empty_append, ByteArray.append_assoc]
theorem writeAll_eq : ∀ (items : List Value) (acc : ByteArray),
    writeAll acc items = acc ++ encodeAll items
  | [], acc => by
    simp only [encodeAll, writeAll, ByteArray.append_empty]
  | item :: rest, acc => by
    simp only [encodeAll, writeAll]
    rw [Value.write_eq item, writeAll_eq rest, Value.write_eq item .empty,
      writeAll_eq rest (.empty ++ encode item), ByteArray.empty_append, ByteArray.append_assoc]
end

theorem encode_uint (n : UInt64) : encode (.uint n) = head 0 n.toNat := by
  simp only [encode, Value.write, writeHead_eq, ByteArray.empty_append]

theorem encode_bytes (b : ByteArray) : encode (.bytes b) = head 2 b.size ++ b := by
  simp only [encode, Value.write, writeHead_eq, ByteArray.empty_append]

theorem encode_text (s : String) : encode (.text s) = head 3 s.utf8ByteSize ++ s.toUTF8 := by
  simp only [encode, Value.write, writeHead_eq, ByteArray.empty_append]

theorem encode_array (items : List Value) :
    encode (.array items) = head 4 items.length ++ encodeAll items := by
  simp only [encode, Value.write]
  rw [writeAll_eq, writeHead_eq, ByteArray.empty_append]

theorem encodeAll_nil : encodeAll [] = ByteArray.empty := by
  simp only [encodeAll, writeAll]

theorem encodeAll_cons (v : Value) (rest : List Value) :
    encodeAll (v :: rest) = encode v ++ encodeAll rest := by
  rw [encodeAll, writeAll, Value.write_eq, writeAll_eq, ByteArray.empty_append]

theorem encodeAll_append (xs ys : List Value) :
    encodeAll (xs ++ ys) = encodeAll xs ++ encodeAll ys := by
  induction xs with
  | nil => rw [List.nil_append, encodeAll_nil, ByteArray.empty_append]
  | cons x xs ih =>
    rw [List.cons_append, encodeAll_cons, encodeAll_cons, ih, ByteArray.append_assoc]

/-- Every encoding has at least one byte. -/
theorem size_encode_pos (v : Value) : 0 < (encode v).size := by
  cases v with
  | uint n => rw [encode_uint, size_head]; omega
  | bytes b => rw [encode_bytes, ByteArray.size_append, size_head]; omega
  | text s => rw [encode_text, ByteArray.size_append, size_head]; omega
  | array items => rw [encode_array, ByteArray.size_append, size_head]; omega

/-- A sequence has at least one byte for each of its items. -/
theorem length_le_size (items : List Value) : items.length ≤ (encodeAll items).size := by
  induction items with
  | nil => exact Nat.zero_le _
  | cons x xs ih =>
    rw [encodeAll_cons, ByteArray.size_append, List.length_cons]
    have := size_encode_pos x
    omega

/-- An item of a sequence is no longer than the sequence. -/
theorem size_encode_le {v : Value} {items : List Value} (h : v ∈ items) :
    (encode v).size ≤ (encodeAll items).size := by
  induction items with
  | nil => cases h
  | cons x xs ih =>
    rw [encodeAll_cons, ByteArray.size_append]
    cases h with
    | head => omega
    | tail _ hmem => have := ih hmem; omega

theorem depths_nil : depths [] = 0 := by
  simp only [depths]

theorem depths_cons (v : Value) (rest : List Value) :
    depths (v :: rest) = max v.depth (depths rest) := by
  simp only [depths]

/-- An item of a list is no deeper than the list. -/
theorem depth_le_depths {v : Value} {items : List Value} (h : v ∈ items) :
    v.depth ≤ depths items := by
  induction items with
  | nil => cases h
  | cons x xs ih =>
    rw [depths_cons]
    cases h with
    | head => omega
    | tail _ hmem => have := ih hmem; omega

theorem depth_array (items : List Value) : (Value.array items).depth = depths items + 1 := by
  simp only [Value.depth]

end SafeVote.Cbor
