import SafeVote.Format2.PrivateDraft

/-! # Byte ranges and review slices at the private Wasm boundary

This models the range predicate in `wasm/draft.c` and the byte layout in
`wasm/draft-worker.ts`. It assumes stable memory containing the stated
bytes. It does not verify the compiler, allocator, C or JavaScript runtime,
worker transfer, token lifetime or erasure. -/

namespace SafeVote.Format2.DraftMemory
open Profile

/-- Wasm32 page arithmetic and the subtraction guard in `valid`. -/
def valid (pages p n : UInt32) : Bool :=
  let bytes := pages * 65536
  p != 0 && p < bytes && n ≤ bytes - p

/-- The reactor's 256 MiB maximum is 4096 pages. Ending exactly at the
    boundary is permitted. Even the start of an empty field must lie inside. -/
theorem valid_iff {pages p n : UInt32} (cap : pages.toNat ≤ 4096) :
    valid pages p n = true ↔
      0 < p.toNat ∧ p.toNat < pages.toNat * 65536 ∧
        p.toNat + n.toNat ≤ pages.toNat * 65536 := by
  have size : (pages * 65536).toNat = pages.toNat * 65536 := by
    rw [UInt32.toNat_mul, show (65536 : UInt32).toNat = 65536 by decide]
    exact Nat.mod_eq_of_lt (by omega)
  simp only [valid, Bool.and_eq_true, bne_iff_ne, decide_eq_true_eq, ne_eq,
    ← UInt32.toNat_inj, UInt32.toNat_zero]
  constructor
  · rintro ⟨⟨pos, lt⟩, fits⟩
    rw [UInt32.le_iff_toNat_le, UInt32.toNat_sub_of_le _ _ (UInt32.le_of_lt lt), size] at fits
    rw [UInt32.lt_iff_toNat_lt, size] at lt
    omega
  · rintro ⟨pos, lt, fits⟩
    have inside : p < pages * 65536 := UInt32.lt_iff_toNat_lt.mpr (by omega)
    refine ⟨⟨by omega, inside⟩, ?_⟩
    rw [UInt32.le_iff_toNat_le, UInt32.toNat_sub_of_le _ _ (UInt32.le_of_lt inside), size]
    omega

/-- For each input, `draft-thread.ts` requests at least one byte from
    malloc, including for an empty field. Given that space and the field
    bytes in memory, the C check accepts, the end does not wrap and the
    half-open slice excludes both neighboring regions. -/
theorem copy_exact {pages p n : UInt32} (cap : pages.toNat ≤ 4096)
    (before field after : Bytes)
    (memory : (before ++ field ++ after).size = pages.toNat * 65536)
    (nonnull : p ≠ 0) (address : p.toNat = before.size) (length : n.toNat = field.size)
    (space : p.toNat + max 1 field.size ≤ (before ++ field ++ after).size) :
    valid pages p n = true ∧ (p + n).toNat = p.toNat + n.toNat ∧
      (before ++ field ++ after).extract p.toNat (p + n).toNat = field := by
  rw [memory] at space
  have pos : p.toNat ≠ 0 := fun h => nonnull (UInt32.toNat_inj.mp h)
  have endAt : (p + n).toNat = p.toNat + n.toNat := by
    rw [UInt32.toNat_add, Nat.mod_eq_of_lt (by omega)]
  refine ⟨(valid_iff cap).mpr (by omega), endAt, ?_⟩
  rw [endAt, address, length, ← ByteArray.size_append, ByteArray.extract_append_size_left]
  exact ByteArray.extract_append_eq_right rfl ByteArray.size_append

/-- The `SVP1` guard in `isReviewReply` and two slices in `openReview`. The first four bytes
    are the big-endian magic 0x53565031. -/
def reviewFields (b : Bytes) : Option (Bytes × Bytes) :=
  if 36 < b.size ∧ b.size ≤ 1024 * 1024 + 36 ∧ b.extract 0 4 = "SVP1".toUTF8 then
    some (b.extract 4 36, b.extract 36 b.size)
  else none

private theorem signing_size {s : DraftBallot.Snapshot} {seed : Nonce.Seed}
    {marks : List (List Nat)} {d : DraftBallot.Reviewed s Audit.work}
    (made : DraftBallot.prepare s Audit.work seed marks = .ok d) :
    0 < (DraftBallot.signingInput d).size ∧ (DraftBallot.signingInput d).size ≤ 1024 * 1024 := by
  have cap : Audit.work.maxColumns.toNat ≤ 2048 := by decide
  have pipeline := DraftBallot.prepare_result s Audit.work seed marks cap
  rw [made] at pipeline
  obtain ⟨u, ready, rest⟩ := Profile.Checked.bind_ok.mp pipeline.symm
  obtain ⟨_, arity, sealed⟩ := Profile.Checked.bind_ok.mp rest
  cases u
  simp [require] at arity
  obtain ⟨_, same, _, _, count⟩ := DraftBallot.prepare_from_seals cap ready arity sealed
  rw [made] at same
  cases same
  have small := BallotHeader.encoded_size_le d.val.header
  rw [d.val.blank, ByteArray.size_empty] at small
  rw [Cbor.Codec.encode, BallotHeader.body_is_statement_and_signature,
    Cbor.encode_array, Cbor.encodeAll_append, ByteArray.size_append,
    ByteArray.size_append] at small
  unfold DraftBallot.signingInput BallotHeader.signingInput
  simp only [Cbor.encode_array, List.length_cons, List.length_nil, Nat.reduceAdd,
    Cbor.encodeAll_cons, Cbor.encodeAll_nil, Cbor.encode_bytes, Cbor.encode_text,
    Cbor.encode_uint, ByteArray.size_append, ByteArray.size_empty, s.election.property]
  have := Cbor.head_bound 4 4
  have := Cbor.head_bound 2 32
  have := Cbor.head_bound 3 "ballot-header".utf8ByteSize
  have := Cbor.head_bound 0 s.version.toNat
  have := Cbor.head_bound 4 d.val.header.statement.length
  have : ("sv2/id".toUTF8.push 0).size = 7 := by decide
  have : "ballot-header".toUTF8.size = 13 := by decide
  omega

/-- These are the preparation and storage facts returned by
    `PrivateDraft.select_stores`. The resulting reply passes the worker's
    size and magic checks and yields the exact tracker and signing bytes. -/
theorem review_exact {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential}
    {seed : Nonce.Seed} {marks : List (List Nat)} {d : DraftBallot.Reviewed a.snapshot Audit.work}
    {w w' : Void IO.RealWorld} {r : DraftSession.Review}
    (made : AuthenticatedDraft.prepare a seed marks = .ok d)
    (stored : DraftSession.StoredReview a d w w' r) :
    reviewFields ("SVP1".toUTF8 ++ r.tracker.val ++ r.signingInput) =
      some ((ContestProof.digest (DraftBallot.signingInput d)).val, DraftBallot.signingInput d) := by
  obtain ⟨pos, small⟩ := signing_size made
  have magic : "SVP1".toUTF8.size = 4 := by decide
  have width : ("SVP1".toUTF8 ++ r.tracker.val).size = 36 := by
    rw [ByteArray.size_append, magic, r.tracker.property]
  have tag : ("SVP1".toUTF8 ++ r.tracker.val ++ r.signingInput).extract 0 4 = "SVP1".toUTF8 := by
    rw [ByteArray.append_assoc, ByteArray.extract_append_eq_left magic.symm]
  have tracker : ("SVP1".toUTF8 ++ r.tracker.val ++ r.signingInput).extract 4 36 = r.tracker.val := by
    rw [← width, ByteArray.extract_append_size_left]
    exact ByteArray.extract_append_eq_right magic.symm ByteArray.size_append
  unfold reviewFields
  rw [ite_eq_left ⟨by rw [ByteArray.size_append, width, stored.1]; omega,
    by rw [ByteArray.size_append, width, stored.1]; omega, tag⟩,
    tracker, ByteArray.extract_append_eq_right width.symm ByteArray.size_append,
    stored.2.1, stored.1]

end SafeVote.Format2.DraftMemory
