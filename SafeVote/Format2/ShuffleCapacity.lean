import SafeVote.Format2.ShuffleProof
import SafeVote.Cbor.Encoding

/-! Exact byte cost of the integer shuffle proof in the current reader. This
    counts only the nine-field CBOR proof; the stage verifier also limits the
    dimensions of its input and output matrices. -/
namespace SafeVote.Format2.ShuffleCapacity
open Profile Cbor ShuffleProof

def arrayHeadBytes (n : Nat) := (head 4 n).size

/-- Each row has two 515-byte encoded points and two 34-byte encoded scalars.
    Each column has one encoded scalar. The outer array head and four fixed
    scalars occupy 137 bytes; the five vector heads depend on their lengths. -/
def proofBytes (n w : Nat) :=
  1098*n + 34*w + 137 + 4*arrayHeadBytes n + arrayHeadBytes w

private theorem items_size (xs : List Bytes) (k : Nat) (sizes : ∀ x ∈ xs, x.size = k) :
    (encodeAll (xs.map Value.bytes)).size = xs.length * ((head 2 k).size + k) := by
  induction xs with
  | nil => simp [encodeAll_nil]
  | cons x xs ih =>
    rw [List.map_cons, encodeAll_cons, ByteArray.size_append, encode_bytes,
      ByteArray.size_append, sizes x (by simp), ih (fun y hy => sizes y (by simp [hy])),
      List.length_cons, Nat.succ_mul]
    omega

private theorem vector_size (xs : List Bytes) (k : Nat) (sizes : ∀ x ∈ xs, x.size = k) :
    (Cbor.encode (.array (xs.map Value.bytes))).size =
      arrayHeadBytes xs.length + xs.length * ((head 2 k).size + k) := by
  rw [encode_array, ByteArray.size_append, items_size xs k sizes, List.length_map]
  rfl

private theorem byte_size (x : Bytes) (k : Nat) (size : x.size = k) :
    (Cbor.encode (.bytes x)).size = (head 2 k).size + k := by
  rw [encode_bytes, ByteArray.size_append, size]

theorem exact_size {n w : Nat} {raw : Bytes} {b : Body} (ok : read n w raw = .ok b) :
    raw.size = proofBytes n w := by
  obtain ⟨encoded, _, valid⟩ := read_ok ok
  have p (xs) (h : xs ∈ [b.permutation, b.chain]) := vector_size xs 512
    (fun x hx => (valid.points xs h x hx).1)
  have s (xs) (h : xs ∈ [b.columns, b.links, b.permuted]) := vector_size xs 32
    (fun x hx => (valid.scalars xs (List.mem_cons_of_mem _ h) x hx).1)
  have f (x) (h : x ∈ [b.challenge, b.sum, b.product, b.weighted]) := byte_size x 32
    ((valid.scalars _ (by simp) x h).1)
  rw [encoded]
  change (Cbor.encode (.array [.array (b.permutation.map Value.bytes), .array (b.chain.map Value.bytes),
    .bytes b.challenge, .bytes b.sum, .bytes b.product, .bytes b.weighted,
    .array (b.columns.map Value.bytes), .array (b.links.map Value.bytes),
    .array (b.permuted.map Value.bytes)])).size = _
  rw [encode_array]
  simp only [encodeAll_cons, encodeAll_nil, ByteArray.size_append, ByteArray.size_empty,
    List.length_cons, List.length_nil, p _ (by simp : b.permutation ∈ _),
    p _ (by simp : b.chain ∈ _), s _ (by simp : b.columns ∈ _), s _ (by simp : b.links ∈ _),
    s _ (by simp : b.permuted ∈ _), f _ (by simp : b.challenge ∈ _), f _ (by simp : b.sum ∈ _),
    f _ (by simp : b.product ∈ _), f _ (by simp : b.weighted ∈ _)]
  obtain ⟨pLen,cLen,sLen,lLen,uLen⟩ := valid.counts
  rw [pLen,cLen,sLen,lLen,uLen]
  have small : (head 2 32).size = 2 := rfl
  have large : (head 2 512).size = 3 := rfl
  have outer : (head 4 9).size = 1 := rfl
  simp only [small, large, outer, proofBytes]
  omega

theorem max_rows {n w : Nat} {raw : Bytes} {b : Body} (ok : read n w raw = .ok b) :
    n ≤ 954 := by
  obtain ⟨_, cap, valid⟩ := read_ok ok
  rw [exact_size ok] at cap
  have width := valid.positive.2
  change 1098*n + 34*w + 137 + 4*arrayHeadBytes n + arrayHeadBytes w ≤ 1048576 at cap
  omega

/-- At width one, the canonical size crosses 1 MiB between 954 and 955
    rows. These are encoding lengths, independent of the arithmetic checks. -/
theorem one_column_boundary :
    proofBytes 954 1 = 1047676 ∧ proofBytes 955 1 = 1048774 := ⟨rfl, rfl⟩

theorem county_minimum {w : Nat} (width : 0 < w) : 53690188 ≤ proofBytes 48898 w := by
  have rowHead : arrayHeadBytes 48898 = 3 := rfl
  have colHead : 1 ≤ arrayHeadBytes w := by simp [arrayHeadBytes, size_head]
  rw [proofBytes, rowHead]
  omega

theorem county_single_unit {w : Nat} {raw : Bytes} {b : Body} :
    read 48898 w raw ≠ .ok b := by
  intro ok
  have := max_rows ok
  omega

end SafeVote.Format2.ShuffleCapacity
