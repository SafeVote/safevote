import SafeVote.Format2.CurveShuffle
import SafeVote.Cbor.SizeBounds

/-! Encoded size of an accepted P-384 shuffle proof and the maximum size
    over the bounded preview's admissible matrix shapes. -/
namespace SafeVote.Format2.CurveShuffleCapacity
open Profile Cbor ShuffleProof ShuffleCapacity

theorem exact_size {n w : Nat} {raw : Bytes} {b : Body} (ok : readCurve n w raw = .ok b) :
    raw.size = CurveShuffle.proofBytes n w := by
  obtain ⟨encoded, _, valid⟩ := readCurve_ok ok
  have p (xs) (h : xs ∈ [b.permutation, b.chain]) := vector_size xs 49
    (fun x hx => (valid.points xs h x hx).1)
  have s (xs) (h : xs ∈ [b.columns, b.links, b.permuted]) := vector_size xs 48
    (fun x hx => (valid.scalars xs (List.mem_cons_of_mem _ h) x hx).1)
  have f (x) (h : x ∈ [b.challenge, b.sum, b.product, b.weighted]) := byte_size x 48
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
  have small : (head 2 48).size = 2 := rfl
  have large : (head 2 49).size = 2 := rfl
  have outer : (head 4 9).size = 1 := rfl
  simp only [small, large, outer, CurveShuffle.proofBytes]
  omega

/-- The largest encoding among the admissible dimensions is 64 rows by
    4 columns. Its 13,338 bytes fit in one proof chunk. -/
theorem max_proof_bytes {n w : Nat} (rows : 1 ≤ n) (cap : n ≤ 64) (cells : n*w ≤ 256) :
    CurveShuffle.proofBytes n w ≤ 13338 := by
  unfold CurveShuffle.proofBytes
  have hr : arrayHeadBytes n ≤ 9 := head_bound 4 n
  have hw : arrayHeadBytes w ≤ 9 := head_bound 4 w
  by_cases single : n = 1
  · subst n
    simp only [Nat.one_mul] at cells
    omega
  by_cases small : n ≤ 32
  · have := Nat.mul_le_mul_right w (show 2 ≤ n by omega)
    omega
  by_cases full : n = 64
  · subst n
    have col : w < 24 := by omega
    have rowHead : arrayHeadBytes 64 = 2 := rfl
    have colHead : arrayHeadBytes w = 1 := by simp [arrayHeadBytes, size_head, tailOf, col]
    rw [rowHead, colHead]
    omega
  have := Nat.mul_le_mul_right w (show 33 ≤ n by omega)
  omega

theorem largest_shape : CurveShuffle.proofBytes 64 4 = 13338 := rfl

theorem fits_one_chunk {n w : Nat} {raw : Bytes} {b : Body} (ok : readCurve n w raw = .ok b)
    (rows : n ≤ 64) (cells : n*w ≤ 256) : raw.size ≤ ShuffleTransport.chunkBytes := by
  rw [exact_size ok]
  exact Nat.le_trans (max_proof_bytes (readCurve_ok ok).2.2.positive.1 rows cells) (by decide)

end SafeVote.Format2.CurveShuffleCapacity
