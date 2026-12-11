import SafeVote.Format2.Recording

/-! # Reading the SVD1 packet produced by the recorder

These are framing facts only. They make no claim about the validity of a
definition, an amendment, a signature or a checkpoint. -/

namespace SafeVote.Format2.Recording
open Profile

/-- The four reader caps and total packet budget also bound every length word. -/
structure RulesBounded (x : DefinitionWire.Input) : Prop where
  size : (encodeRules x).size ≤ DefinitionWire.maxBytes
  prior : x.prior.length ≤ 64
  entries : x.entries.length ≤ 4096
  ceremony : x.ceremony.length ≤ 256
  changes : x.changes.length ≤ 64

private noncomputable abbrev frames (xs : List Bytes) : Bytes :=
  xs.foldr (fun b tail => fixed 4 b.size ++ (b ++ tail)) .empty

private theorem join_frames (xs : List Bytes) (pre : Bytes) :
    xs.foldl (fun acc b => acc ++ fixed 4 b.size ++ b) pre = pre ++ frames xs := by
  induction xs generalizing pre with
  | nil => simp [frames]
  | cons x xs ih =>
    rw [List.foldl_cons, ih, ByteArray.append_assoc, ByteArray.append_assoc]
    rfl

private noncomputable abbrev header (x : DefinitionWire.Input) :=
  "SVD1".toUTF8 ++ fixed 4 x.prior.length ++ fixed 4 x.entries.length ++
    fixed 4 x.ceremony.length ++ fixed 4 x.changes.length

private noncomputable abbrev payload (x : DefinitionWire.Input) :=
  [x.locked, x.head, x.lock, x.note] ++ x.prior ++ x.entries ++ x.ceremony ++
    x.changes.flatMap (fun c => [c.1, c.2])

private theorem layout (x : DefinitionWire.Input) :
    encodeRules x = header x ++ frames (payload x) := by
  rw [← join_frames, payload, List.foldl_append, List.foldl_flatMap]
  rfl

private theorem cut (pre b tail : Bytes) :
    (pre ++ (b ++ tail)).extract pre.size (pre.size + b.size) = b := by
  have h := ByteArray.extract_append_size_add (a := pre) (b := b ++ tail)
    (i := 0) (j := b.size)
  rw [Nat.add_zero, ByteArray.extract_append_eq_left rfl] at h
  exact h

private theorem word_at (pre tail : Bytes) {n : Nat} (fit : n < 256^4) :
    HistoryWire.word (pre ++ (fixed 4 n ++ tail)) pre.size = n := by
  have h := cut pre (fixed 4 n) tail
  rw [fixed_size] at h
  rw [HistoryWire.word, h, num_fixed fit]

private theorem loop (raw : Bytes)
    (f : Nat → Nat × List Bytes → Check (ForInStep (Nat × List Bytes)))
    (step : ∀ i (pre b tail : Bytes) acc, raw = pre ++ (fixed 4 b.size ++ (b ++ tail)) →
      f i (pre.size, acc) = .ok (.yield (pre.size + 4 + b.size, b :: acc)))
    (xs : List Bytes) (i : Nat) (pre : Bytes) (acc : List Bytes)
    (h : raw = pre ++ frames xs) :
    forIn (List.range' i xs.length) (pre.size, acc) f = .ok (raw.size, xs.reverse ++ acc) := by
  induction xs generalizing i pre acc with
  | nil =>
    simp only [frames, List.foldr_nil, ByteArray.append_empty] at h
    rw [h]
    rfl
  | cons b xs ih =>
    have next := ih (i+1) (pre ++ fixed 4 b.size ++ b) (b :: acc)
      (by rw [ByteArray.append_assoc, ByteArray.append_assoc]; exact h)
    rw [ByteArray.size_append, ByteArray.size_append, fixed_size] at next
    rw [List.length_cons, List.range'_succ, List.forIn_cons, step i pre b (frames xs) acc h,
      List.reverse_cons, List.append_assoc, List.singleton_append]
    exact next

private theorem fields_ok {raw : Bytes} {xs : List Bytes} {pre : Bytes}
    (h : raw = pre ++ frames xs) (size : raw.size ≤ DefinitionWire.maxBytes) :
    HistoryWire.fields raw pre.size xs.length = .ok (xs, raw.size) := by
  simp only [HistoryWire.fields, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    Nat.sub_zero, Nat.add_sub_cancel, Nat.div_one]
  refine Checked.bind_ok.mpr ⟨_, loop raw _ ?_ xs 0 pre [] h, ?_⟩
  · intro i start b tail acc enc
    have room := congrArg ByteArray.size enc
    simp only [ByteArray.size_append, fixed_size] at room
    have bound : DefinitionWire.maxBytes < 256^4 := by decide
    have word := word_at start (b ++ tail) (n := b.size) (by omega)
    rw [← enc] at word
    have value := cut (start ++ fixed 4 b.size) b tail
    rw [ByteArray.append_assoc, ← enc, ByteArray.size_append, fixed_size] at value
    refine Checked.bind_ok.mpr ⟨(b, start.size + 4 + b.size), ?_, rfl⟩
    refine Checked.bind_ok.mpr ⟨b.size, ?_, ?_⟩
    · refine Checked.bind_ok.mpr ⟨(), Checked.require_ok.mpr (decide_eq_true ?_), ?_⟩
      · dsimp; omega
      · exact congrArg Except.ok word
    · refine Checked.bind_ok.mpr ⟨(), Checked.require_ok.mpr (decide_eq_true ?_), ?_⟩
      · dsimp; omega
      · exact congrArg (fun bytes => Except.ok (bytes, start.size + 4 + b.size)) value
  · simp only [List.append_nil, List.reverse_reverse]; rfl

private theorem payload_length (x : DefinitionWire.Input) :
    (payload x).length =
      4 + x.prior.length + x.entries.length + x.ceremony.length + 2 * x.changes.length := by
  have paired (ps : List (Bytes × Bytes)) :
      (ps.flatMap fun c => [c.1, c.2]).length = 2 * ps.length := by
    induction ps with
    | nil => rfl
    | cons c cs ih =>
      simp only [List.flatMap_cons, List.length_append, ih, List.length_cons, List.length_nil]
      omega
  simp only [payload, List.length_append, paired]
  rfl

private theorem count_at {raw pre tail : Bytes} {pos n : Nat}
    (enc : raw = pre ++ (fixed 4 n ++ tail)) (offset : pre.size = pos) (fit : n < 256^4) :
    HistoryWire.word raw pos = n := by
  rw [enc, ← offset, word_at pre tail fit]

private theorem ok_bind {α β : Type} (a : α) (f : α → Check β) :
    ((Except.ok a : Check α) >>= f) = f a := rfl

/-- The recorder's SVD1 encoder round-trips every ordered attachment, including
    prior drafts, ceremony bodies and the two fields of every amendment. -/
theorem read_encodeRules {x : DefinitionWire.Input} (h : RulesBounded x) :
    DefinitionWire.read (encodeRules x) = .ok x := by
  obtain ⟨size, prior, entries, ceremony, changes⟩ := h
  let a := "SVD1".toUTF8
  let b := a ++ fixed 4 x.prior.length
  let c := b ++ fixed 4 x.entries.length
  let d := c ++ fixed 4 x.ceremony.length
  have ha : a.size = 4 := rfl
  have hb : b.size = 8 := by simp only [b, ByteArray.size_append, ha, fixed_size]
  have hc : c.size = 12 := by simp only [c, ByteArray.size_append, hb, fixed_size]
  have hd : d.size = 16 := by simp only [d, ByteArray.size_append, hc, fixed_size]
  have head : (header x).size = 20 := by
    change (d ++ fixed 4 x.changes.length).size = _
    rw [ByteArray.size_append, hd, fixed_size]
  have enough : 20 ≤ (encodeRules x).size := by
    rw [layout, ByteArray.size_append, head]; omega
  have magic : (encodeRules x).extract 0 4 = a := by
    rw [layout, header, ByteArray.append_assoc, ByteArray.append_assoc,
      ByteArray.append_assoc, ByteArray.append_assoc]
    exact ByteArray.extract_append_eq_left ha.symm
  have n1 : HistoryWire.word (encodeRules x) 4 = x.prior.length := by
    rw [layout, header, ByteArray.append_assoc, ByteArray.append_assoc,
      ByteArray.append_assoc, ByteArray.append_assoc]
    exact count_at rfl ha (by omega)
  have n2 : HistoryWire.word (encodeRules x) 8 = x.entries.length := by
    rw [layout, header, ByteArray.append_assoc, ByteArray.append_assoc, ByteArray.append_assoc]
    exact count_at rfl hb (by omega)
  have n3 : HistoryWire.word (encodeRules x) 12 = x.ceremony.length := by
    rw [layout, header, ByteArray.append_assoc, ByteArray.append_assoc]
    exact count_at rfl hc (by omega)
  have n4 : HistoryWire.word (encodeRules x) 16 = x.changes.length := by
    rw [layout, header, ByteArray.append_assoc]
    exact count_at rfl hd (by omega)
  have fields := fields_ok (layout x) size
  rw [head, payload_length] at fields
  simp only [DefinitionWire.read, require, decide_eq_true size, decide_eq_true enough,
    magic, show a = "SVD1".toUTF8 from rfl, beq_self_eq_true, Bool.and_self, n1, n2, n3, n4,
    decide_eq_true prior, decide_eq_true entries, decide_eq_true ceremony, decide_eq_true changes,
    ite_true, fields, ok_bind, payload, List.append_assoc, List.cons_append,
    List.nil_append, List.splitAt_eq, List.take_left, List.drop_left]
  refine Checked.bind_ok.mpr ⟨x.changes, ?_, rfl⟩
  generalize x.changes = changes
  induction changes with
  | nil => rfl
  | cons c cs ih => exact congrArg (Except.map (c :: ·)) ih

end SafeVote.Format2.Recording
