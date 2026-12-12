import SafeVote.Format2.ContestProof
import SafeVote.Format2.WriteInChunks

/-! Wire sizes for one binary contest with three named options, one open write-in
slot and one selection allowed. A blank ballot carries the same encrypted fields.
The size calculation below counts the canonical contest part before its frame. -/
namespace SafeVote.Format2.OpenSizeBound
open Cbor Profile ContestProof

private theorem array_header (n : Nat) : 1 ≤ (head 4 n).size := by
  rw [size_head]; omega

private theorem pair_size {a b : Bytes} (n : Nat) (ha : a.size = n) (hb : b.size = n) :
    (encode (pair a b)).size = 1 + 2 * ((head 2 n).size + n) := by
  simp only [pair, encode_array, List.length_cons, List.length_nil, Nat.reduceAdd,
    encodeAll_cons, encodeAll_nil, encode_bytes, ByteArray.size_append, ByteArray.size_empty, ha, hb]
  have h : (head 4 2).size = 1 := by decide
  omega

theorem ciphertext_bytes (ct : Cipher) : (encode (ciphertext ct)).size = 1031 := by
  exact (pair_size 512 (fixed_size ..) (fixed_size ..)).trans (by decide)

private theorem response_bytes (r : Response) :
    (encode (pair (scalar r.c) (scalar r.v))).size = 69 := by
  exact (pair_size 32 (fixed_size ..) (fixed_size ..)).trans (by decide)

theorem binary_proof_bytes (a b : Response) : (encode (responses [a,b])).size = 139 := by
  simp only [responses, List.map_cons, List.map_nil, encode_array, List.length_cons, List.length_nil,
    Nat.reduceAdd, encodeAll_cons, encodeAll_nil, ByteArray.size_append, ByteArray.size_empty,
    response_bytes]
  decide

private theorem list_size (xs : List α) (f : α → Value) {n : Nat}
    (h : ∀ x, (encode (f x)).size = n) : (encodeAll (xs.map f)).size = n * xs.length := by
  induction xs with
  | nil => simp [encodeAll_nil]
  | cons x xs ih =>
    simp only [List.map_cons, encodeAll_cons, ByteArray.size_append, h, ih, List.length_cons,
      Nat.mul_succ, Nat.add_comm]

/-- Canonical §6.1 contest part, with one binary proof per mark, one binary limit
proof, and a single §6.7 text slot containing the encrypted two-byte chunks. -/
def part (name : String) (marks chunks : List Cipher) (proofs : List (Response × Response))
    (limit : Response × Response) : Value :=
  .array [.text name, .array (marks.map ciphertext),
    .array (proofs.map fun p => responses [p.1,p.2]), .array [responses [limit.1,limit.2]],
    .array [.array (chunks.map ciphertext)]]

/-- Exact size including CBOR heads. The text identifier and chunk-count heads
are retained symbolically for every supported contest name or text-slot width. -/
theorem part_bytes (name : String) (marks chunks : List Cipher) (proofs : List (Response × Response))
    (limit : Response × Response) (cols : marks.length = 4) (rs : proofs.length = 4) :
    (encode (part name marks chunks proofs limit)).size =
      (encode (.text name)).size + 4824 + (head 4 chunks.length).size + 1031 * chunks.length := by
  have ssl := list_size proofs (fun p => responses [p.1,p.2])
    (fun p => binary_proof_bytes p.1 p.2)
  have mark := list_size marks ciphertext ciphertext_bytes
  have text := list_size chunks ciphertext ciphertext_bytes
  simp only [part, encode_array, List.length_cons, List.length_nil, Nat.reduceAdd,
    encodeAll_cons, encodeAll_nil, ByteArray.size_append, ByteArray.size_empty,
    List.length_map, cols, rs, binary_proof_bytes] at *
  have header1 : (head 4 1).size = 1 := by decide
  have header4 : (head 4 4).size = 1 := by decide
  have header5 : (head 4 5).size = 1 := by decide
  omega

/-- Four selected mark positions include the write-in mark. A positive text budget
allocates at least one chunk, even when this particular voter leaves the slot empty. -/
theorem county_part_floor (name : Token) (marks chunks : List Cipher)
    (proofs : List (Response × Response)) (limit : Response × Response)
    (cols : marks.length = 4) (rs : proofs.length = 4)
    (layout : WriteInChunks.Layout) (positive : 0 < layout.maxBytes)
    (width : chunks.length = layout.width) :
    5858 ≤ (encode (part name.val marks chunks proofs limit)).size := by
  rw [part_bytes _ _ _ _ _ cols rs, encode_text, ByteArray.size_append, size_head]
  have named := name.property
  simp only [isToken, Bool.and_eq_true, decide_eq_true_eq] at named
  have bytes : name.val.toUTF8.size = name.val.utf8ByteSize := String.size_toByteArray
  have header := array_header chunks.length
  simp only [WriteInChunks.Layout.width] at width
  omega


/-- The digest-checked part in the voter packet consists of these same canonical
bytes. This bound includes no outer framing, credential or ballot signature. -/
theorem bound_part_floor {shape : ContestShape} {digest : Digest} {raw : Bytes}
    (name : Token) (marks chunks : List Cipher) (proofs : List (Response × Response))
    (limit : Response × Response) (cols : marks.length = 4) (rs : proofs.length = 4)
    (layout : WriteInChunks.Layout) (positive : 0 < layout.maxBytes)
    (width : chunks.length = layout.width)
    (ok : BallotPart.bind shape digest raw = .ok (part name.val marks chunks proofs limit)) :
    5858 ≤ raw.size := by
  rw [(BallotPart.bind_ok ok).2.2.1]
  exact county_part_floor name marks chunks proofs limit cols rs layout positive width

/-- The five cells of the minimum-width mixed row occupy 5156 bytes. -/
theorem mix_row_bytes (cells : List Cipher) (width : cells.length = 5) :
    (encode (.array (cells.map ciphertext))).size = 5156 := by
  rw [encode_array, ByteArray.size_append, List.length_map,
    list_size cells ciphertext ciphertext_bytes, width]
  decide

/-- One public guardian opening cell consists of the 512-byte factor and
two 32-byte scalars read by OpenRow. -/
def factor (f : Nat × Response) : Value :=
  .array [.bytes (point f.1), pair (scalar f.2.c) (scalar f.2.v)]

theorem factor_bytes (f : Nat × Response) : (encode (factor f)).size = 585 := by
  have h := response_bytes f.2
  simp only [factor, encode_array, List.length_cons, List.length_nil, Nat.reduceAdd,
    encodeAll_cons, encodeAll_nil, ByteArray.size_append, ByteArray.size_empty, h,
    encode_bytes, point, fixed_size]
  decide

theorem guardian_row_bytes (cells : List (Nat × Response)) (width : cells.length = 5) :
    (encode (.array (cells.map factor))).size = 2926 := by
  rw [encode_array, ByteArray.size_append, List.length_map, list_size cells factor factor_bytes, width]
  decide

/-- Sum of actual byte lengths of retained original contest parts. -/
theorem county_originals (parts : List Bytes) (turnout : parts.length = 48898)
    (each : ∀ b ∈ parts, 5858 ≤ b.size) : 286444484 ≤ (parts.map ByteArray.size).sum := by
  have bound (xs : List Bytes) (sizes : ∀ b ∈ xs, 5858 ≤ b.size) :
      5858 * xs.length ≤ (xs.map ByteArray.size).sum := by
    induction xs with
    | nil => simp
    | cons x xs ih =>
      have first := sizes x (by simp)
      have rest := ih (fun b m => sizes b (by simp [m]))
      simp only [List.length_cons, List.map_cons, List.sum_cons, Nat.mul_succ]
      omega
  simpa [turnout] using bound parts each

end SafeVote.Format2.OpenSizeBound
