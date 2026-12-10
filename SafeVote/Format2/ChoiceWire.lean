import SafeVote.Format2.BallotHeader

/-! # Private named choices for a local test draft

This is an in-memory interface, never a public row or a command-line input.
Preserve both supplied orders. Only the authenticated style can decide
contest order, option membership, duplicates, and the allowed selection count.
-/
namespace SafeVote.Format2.ChoiceWire
open Cbor Profile

/-- At most 66 bytes per encoded token, including its CBOR header. Allow
    four more bytes per contest for the pair and selected-list headers. -/
def maxBytes : Nat := 160 * 1024

structure Contest where
  contestId : Token
  selected : { xs : List Token // 0 ≤ xs.length ∧ xs.length ≤ 1024 }

structure Input where
  amendment : Digest
  styleId : Token
  contests : { xs : List Contest // 1 ≤ xs.length ∧ xs.length ≤ 256 }

def Input.choices (x : Input) : List (Token × List Token) :=
  x.contests.val.map fun c => (c.contestId, c.selected.val)

def Input.count (x : Input) : Nat :=
  (x.contests.val.map fun c => c.selected.val.length).sum

private def contest : Codec Contest :=
  (Codec.record (.field .token (.field (.list .token 0 1024) .nil))).iso
    (fun (id, selected, ()) => ⟨id,selected⟩) (fun c => (c.contestId,c.selected,()))

def codec : Codec Input :=
  let tag : Codec Unit := .enumeration [()] (fun _ => "sv2/private-choices/1")
  (Codec.record (.field tag (.field (.bytes 32) (.field .token
    (.field (.list contest 1 256) .nil))))).iso
    (fun ((), digest, style, contests, ()) => ⟨digest,style,contests⟩)
    (fun x => ((),x.amendment,x.styleId,x.contests,()))

def limits : Limits := ⟨4, maxBytes⟩

def read (raw : Bytes) : Check Input :=
  if raw.size > maxBytes then .error "limits.exceeded"
  else match codec.decode limits raw with
    | .error _ => .error "invalid-wire"
    | .ok x => if x.count > 2048 then .error "limits.exceeded" else .ok x

theorem read_ok {raw : Bytes} {x : Input} (ok : read raw = .ok x) :
    raw = codec.encode x ∧ raw.size ≤ maxBytes ∧ x.count ≤ 2048 := by
  unfold read at ok
  split at ok
  · cases ok
  rename_i size
  split at ok
  · cases ok
  rename_i found parsed
  split at ok
  · cases ok
  rename_i count
  cases ok
  exact ⟨codec.encode_of_decode parsed, Nat.le_of_not_gt size, Nat.le_of_not_gt count⟩

private theorem short_head {n : Nat} (h : n ≤ 1024) : (head 4 n).size ≤ 3 := by
  rw [size_head]
  unfold tailOf
  split
  · decide
  · rw [size_digits]
    unfold infoOf
    split
    · omega
    split
    · decide
    split
    · decide
    · omega

private theorem token_size (t : Token) : (encode (.text t.val)).size ≤ 66 := by
  have bound : t.val.utf8ByteSize ≤ 64 := by
    have h := t.property
    simp only [isToken, Bool.and_eq_true, decide_eq_true_eq] at h
    exact h.1.2
  rw [encode_text, ByteArray.size_append, size_head]
  change 1 + (tailOf t.val.utf8ByteSize).size + t.val.utf8ByteSize ≤ 66
  unfold tailOf
  split
  · rw [ByteArray.size_empty]
    omega
  · rw [size_digits]
    unfold infoOf
    split
    · omega
    rw [ite_eq_left (show t.val.utf8ByteSize < 256 by omega)]
    change 1 + 1 + t.val.utf8ByteSize ≤ 66
    omega

private def optionValue (t : Token) := Value.text t.val

private theorem option_bounds (xs : List Token) :
    depths (xs.map optionValue) = 0 ∧
    (encodeAll (xs.map optionValue)).size ≤ 66 * xs.length := by
  induction xs with
  | nil => simp [depths_nil, encodeAll_nil]
  | cons t ts ih =>
    rw [List.map_cons, depths_cons, encodeAll_cons, ByteArray.size_append, List.length_cons]
    have ht : (encode (optionValue t)).size ≤ 66 := token_size t
    have hd : (optionValue t).depth = 0 := by simp [optionValue, Value.depth]
    omega

private def contestValue (c : Contest) : Value :=
  .array [.text c.contestId.val, .array (c.selected.val.map optionValue)]

private theorem contest_bounds (cs : List Contest) :
    depths (cs.map contestValue) ≤ 2 ∧
    (encodeAll (cs.map contestValue)).size ≤ 70 * cs.length +
        66 * (cs.map fun c => c.selected.val.length).sum := by
  induction cs with
  | nil => simp [depths_nil, encodeAll_nil]
  | cons c cs ih =>
    have h := option_bounds c.selected.val
    have ht := token_size c.contestId
    have hs := short_head c.selected.property.2
    have hp : (head 4 2).size = 1 := by decide
    have hd : (Value.text c.contestId.val).depth = 0 := by simp [Value.depth]
    rw [List.map_cons, depths_cons, encodeAll_cons, ByteArray.size_append]
    simp only [contestValue, depth_array, depths_cons, depths_nil, hd, encode_array,
      encodeAll_cons, encodeAll_nil, ByteArray.size_append, ByteArray.size_empty,
      List.map_cons, List.length_cons, List.length_nil, List.length_map, List.sum_cons, Nat.reduceAdd, hp] at ih ⊢
    omega

theorem fits (x : Input) (count : x.count ≤ 2048) :
    (codec.enc x).depth ≤ limits.depth ∧ (codec.encode x).size ≤ maxBytes := by
  let val := Value.array [.text "sv2/private-choices/1", .bytes x.amendment.val,
    .text x.styleId.val, .array (x.contests.val.map contestValue)]
  change val.depth ≤ 4 ∧ (encode val).size ≤ 160 * 1024
  have h := contest_bounds x.contests.val
  have n := x.contests.property.2
  have t := token_size x.styleId
  have d := x.amendment.property
  have hs := short_head (show x.contests.val.length ≤ 1024 by omega)
  have hp : (head 4 4).size = 1 := by decide
  have tag : (encode (.text "sv2/private-choices/1")).size = 22 := by decide
  have dig : (encode (.bytes x.amendment.val)).size = 34 := by
    rw [encode_bytes, ByteArray.size_append, d]
    decide
  unfold Input.count at count
  simp only [val, Value.depth, depths_cons, depths_nil, encode_array, encodeAll_cons,
    encodeAll_nil, ByteArray.size_append, ByteArray.size_empty, List.length_cons,
    List.length_nil, List.length_map, Nat.reduceAdd, hp]
  omega

theorem read_encode (x : Input) (count : x.count ≤ 2048) :
    read (codec.encode x) = .ok x := by
  obtain ⟨depth, size⟩ := fits x count
  unfold read
  rw [ite_eq_right (Nat.not_lt.mpr size), codec.decode_encode (by decide) x depth size]
  exact ite_eq_right (Nat.not_lt.mpr count)

end SafeVote.Format2.ChoiceWire
