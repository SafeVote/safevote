import SafeVote.Format2.PrivateDraft

/-! # Byte ranges and reply routing at the private Wasm boundary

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

/-! ## Routing the bytes returned by `PrivateDraft.finish`

Assume the reactor admitted the call and the active worker receives the
Lean reply intact. Model the worker's cursor as the unconsumed suffix. A missing word,
out-of-bounds frame or unrecognized reply gives `none`, representing
a transport error. There is no assumption that every Lean success fits
the worker's separate limits. -/

namespace SafeVote.Format2.DraftMemory
open Profile

private def skipFrame (cap : Nat) (next : Bytes → Bool) (b : Bytes) : Bool :=
  let n := num (b.extract 0 4)
  if 4 ≤ b.size ∧ 0 < n ∧ n ≤ cap ∧ n ≤ b.size - 4 then
    next (b.extract (4 + n) b.size)
  else false

private def skipParts : Nat → Bytes → Bool
  | 0, rest => rest.size == 0
  | n+1, rest => skipFrame BallotPart.maxBytes (skipParts n) rest

private def counted (b : Bytes) : Bool :=
  let n := num (b.extract 0 4)
  if 4 ≤ b.size ∧ 0 < n ∧ n ≤ 256 then skipParts n (b.extract 4 b.size) else false

/-- ASCII grammar of the refusal code, after the seven-byte prefix. -/
def codeFormat (code : Bytes) : Bool :=
  let lower := fun (b : UInt8) => 97 ≤ b && b ≤ 122
  match code.toList with
  | [] => false
  | b :: rest => lower b && rest.all fun x =>
    lower x || (48 ≤ x && x ≤ 57) || x == 46 || x == 45

/-- `SVB1` and `refuse ` have disjoint prefixes. The worker returns the
    original submission or the ASCII reason alone, never an extracted frame. -/
def finishRoute (b : Bytes) : Option (Except Bytes Bytes) :=
  if b.extract 0 4 = "SVB1".toUTF8 then
    let body := skipFrame headerLimit (skipFrame headerLimit (skipFrame headerLimit counted))
    if b.size ≤ 16 * 1024 * 1024 ∧ body (b.extract 4 b.size) then some (.ok b) else none
  else
    let code := b.extract 7 b.size
    if b.size ≤ 135 ∧ b.extract 0 7 = "refuse ".toUTF8 ∧ codeFormat code then
      some (.error code)
    else none

private def frame (b : Bytes) := fixed 4 b.size ++ b

private theorem skip_frame (cap : Nat) (next : Bytes → Bool) (b tail : Bytes)
    (small : (frame b ++ tail).size ≤ 16 * 1024 * 1024) :
    skipFrame cap next (frame b ++ tail) = true ↔
      (0 < b.size ∧ b.size ≤ cap) ∧ next tail = true := by
  have width : (frame b).size = 4 + b.size := by rw [frame, ByteArray.size_append, fixed_size]
  rw [ByteArray.size_append, width] at small
  have word : (frame b ++ tail).extract 0 4 = fixed 4 b.size := by
    rw [frame, ByteArray.append_assoc, ByteArray.extract_append_eq_left (fixed_size ..).symm]
  unfold skipFrame
  rw [word, num_fixed (by omega : b.size < 256 ^ 4)]
  dsimp only
  rw [ByteArray.extract_append_eq_right width.symm ByteArray.size_append]
  split
  · exact ⟨fun h => ⟨by omega, h⟩, And.right⟩
  · rename_i bad
    rw [ByteArray.size_append, width] at bad
    exact iff_of_false (by decide) fun h => by omega

private theorem tail_bound {b tail : Bytes} (ok : (b ++ tail).size ≤ 16 * 1024 * 1024) :
    tail.size ≤ 16 * 1024 * 1024 := by
  rw [ByteArray.size_append] at ok
  omega

private def frames (parts : List Bytes) :=
  parts.foldr (fun b rest => frame b ++ rest) ByteArray.empty

private theorem append_frames (parts : List Bytes) (acc : Bytes) :
    parts.foldl (fun out part => out ++ frame part) acc = acc ++ frames parts := by
  induction parts generalizing acc with
  | nil => simp [frames]
  | cons b rest ih => rw [List.foldl_cons, ih, ByteArray.append_assoc]; rfl

private theorem counted_frames (parts : List Bytes)
    (small : (fixed 4 parts.length ++ frames parts).size ≤ 16 * 1024 * 1024) :
    counted (fixed 4 parts.length ++ frames parts) = true ↔
      (0 < parts.length ∧ parts.length ≤ 256) ∧
      ∀ b ∈ parts, 0 < b.size ∧ b.size ≤ BallotPart.maxBytes := by
  have len : parts.length ≤ (frames parts).size := by
    clear small
    induction parts with
    | nil => exact Nat.zero_le _
    | cons b rest ih =>
      change rest.length + 1 ≤ (fixed 4 b.size ++ b ++ frames rest).size
      rw [ByteArray.size_append, ByteArray.size_append, fixed_size]
      omega
  have fit := tail_bound small
  unfold counted
  rw [ByteArray.extract_append_eq_left (fixed_size ..).symm, num_fixed (by omega)]
  dsimp only
  rw [ByteArray.extract_append_eq_right (fixed_size ..).symm ByteArray.size_append]
  split
  · rename_i limits
    rw [and_iff_right (show 0 < parts.length ∧ parts.length ≤ 256 by omega)]
    clear len small limits
    induction parts with
    | nil => simp [skipParts, frames]
    | cons b rest ih =>
      change (frame b ++ frames rest).size ≤ _ at fit
      change skipFrame _ (skipParts rest.length) (frame b ++ frames rest) = true ↔ _
      rw [skip_frame _ _ _ _ fit, List.forall_mem_cons]
      exact and_congr Iff.rfl (ih (tail_bound fit))
  · rename_i bad
    rw [ByteArray.size_append, fixed_size] at bad
    exact iff_of_false (by decide) fun h => by omega

variable {token : DraftSession.Token} {definition election evidence signature : Bytes}
    {w : Void IO.RealWorld}

/-- Browser limits on the actual fields of a completed ballot. -/
def Fits (d : DraftSession.Completed) : Prop :=
  (PrivateDraft.submission d).size ≤ 16 * 1024 * 1024 ∧
  (0 < (LogEntry.codec.encode d.entry).size ∧ (LogEntry.codec.encode d.entry).size ≤ headerLimit) ∧
  (0 < d.body.header.size ∧ d.body.header.size ≤ headerLimit) ∧
  (0 < d.body.credential.size ∧ d.body.credential.size ≤ headerLimit) ∧
  (0 < d.body.parts.length ∧ d.body.parts.length ≤ 256) ∧
  ∀ b ∈ d.body.parts, 0 < b.size ∧ b.size ≤ BallotPart.maxBytes

open scoped Classical in
/-- On Lean success the worker returns exactly the assembled submission
    if all its limits hold, and reports a transport error otherwise. -/
theorem finish_success {d : DraftSession.Completed}
    (ok : (DraftSession.finishFrom token definition election evidence signature w).val = .ok d) :
    finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      if Fits d then some (.ok (PrivateDraft.submission d)) else none := by
  rw [PrivateDraft.finish_response]
  dsimp only
  rw [ok]
  change finishRoute (PrivateDraft.submission d) = _
  let rest := frame (LogEntry.codec.encode d.entry) ++ (frame d.body.header ++
    (frame d.body.credential ++ (fixed 4 d.body.parts.length ++ frames d.body.parts)))
  have layout : PrivateDraft.submission d = "SVB1".toUTF8 ++ rest := by
    change d.body.parts.foldl (fun out part => out ++ frame part)
      ("SVB1".toUTF8 ++ frame (LogEntry.codec.encode d.entry) ++ frame d.body.header ++
        frame d.body.credential ++ fixed 4 d.body.parts.length) = _
    rw [append_frames]
    simp only [ByteArray.append_assoc, rest]
  have magic : 4 = "SVB1".toUTF8.size := by decide
  unfold finishRoute Fits
  rw [layout, ite_eq_left (ByteArray.extract_append_eq_left magic)]
  dsimp only
  rw [ByteArray.extract_append_eq_right magic ByteArray.size_append]
  by_cases total : ("SVB1".toUTF8 ++ rest).size ≤ 16 * 1024 * 1024
  · have h := tail_bound total
    unfold rest at h ⊢
    simp only [skip_frame _ _ _ _ h, skip_frame _ _ _ _ (tail_bound h),
      skip_frame _ _ _ _ (tail_bound (tail_bound h)),
      counted_frames _ (tail_bound (tail_bound (tail_bound h)))]
    congr 1
  · simp only [total, false_and, ↓reduceIte]

/-- A refusal can never be routed to a submission. The worker returns
    exactly the reason for a valid code of 1–128 ASCII bytes. -/
theorem finish_refused {reason : String}
    (bad : (DraftSession.finishFrom token definition election evidence signature w).val = .error reason) :
    finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      if reason.toUTF8.size ≤ 128 ∧ codeFormat reason.toUTF8 then
        some (.error reason.toUTF8) else none := by
  rw [PrivateDraft.finish_response]
  dsimp only
  rw [bad]
  change finishRoute ("refuse ".toUTF8 ++ reason.toUTF8) = _
  have disjoint : ("refuse ".toUTF8 ++ reason.toUTF8).extract 0 4 ≠ "SVB1".toUTF8 := by
    rw [show "refuse ".toUTF8 = "refu".toUTF8 ++ "se ".toUTF8 by decide,
      ByteArray.append_assoc, ByteArray.extract_append_eq_left (by decide : 4 = "refu".toUTF8.size)]
    decide
  have tag : 7 = "refuse ".toUTF8.size := by decide
  unfold finishRoute
  rw [ite_eq_right disjoint]
  dsimp only
  rw [ByteArray.extract_append_eq_left tag, ByteArray.extract_append_eq_right tag ByteArray.size_append,
    ByteArray.size_append, ← tag]
  simp only [true_and, eq_self, show 7 + reason.toUTF8.size ≤ 135 ↔ reason.toUTF8.size ≤ 128 by omega]

end SafeVote.Format2.DraftMemory
