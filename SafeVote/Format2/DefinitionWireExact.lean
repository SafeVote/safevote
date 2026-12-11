import SafeVote.Format2.DefinitionReply
import SafeVote.Format2.PacketExtension

/-! # Extending a witnessed definition packet

SVD1 consumes four counts and a fixed number of length-delimited fields.
Appending bytes preserves both the old fields and the final read position.
The initial size guard takes precedence over the final EOF check. -/
namespace SafeVote.Format2.HistoryWire
open Profile

theorem word_append {raw : Bytes} (tail : Bytes) (i : Nat) (room : i + 4 ≤ raw.size) :
    word (raw ++ tail) i = word raw i := by
  rw [word, word, PacketReader.cut _ _ _ _ room]

private theorem replay {α : Type} {xs : List Nat} {a b : α}
    {f g : Nat → α → Check (ForInStep α)}
    (ok : forIn xs a f = .ok b)
    (extend : ∀ i acc result, f i acc = .ok result → g i acc = .ok result) :
    forIn xs a g = .ok b := by
  induction xs generalizing a with
  | nil => exact ok
  | cons i xs ih =>
    rw [List.forIn_cons, Checked.bind_ok] at ok ⊢
    obtain ⟨next, step, rest⟩ := ok
    refine ⟨next, extend i a _ step, ?_⟩
    cases next with
    | done => exact rest
    | yield => exact ih rest

theorem fields_append {raw : Bytes} {start count pos : Nat} {values : List Bytes}
    (ok : fields raw start count = .ok (values, pos)) (tail : Bytes) :
    fields (raw ++ tail) start count = .ok (values, pos) := by
  simp only [fields, Std.Legacy.Range.forIn_eq_forIn_range'] at ok ⊢
  obtain ⟨result, loop, finish⟩ := Checked.bind_ok.mp ok
  refine Checked.bind_ok.mpr ⟨result, replay loop ?_, finish⟩
  intro i acc out step
  obtain ⟨value, field, done⟩ := Checked.bind_ok.mp step
  refine Checked.bind_ok.mpr ⟨value, ?_, done⟩
  obtain ⟨n, number, field⟩ := Checked.bind_ok.mp field
  obtain ⟨_, room, size⟩ := Checked.bind_ok.mp number
  obtain ⟨_, enough, returned⟩ := Checked.bind_ok.mp field
  have hw := of_decide_eq_true (Checked.require_ok.mp room)
  have hb := of_decide_eq_true (Checked.require_ok.mp enough)
  refine Checked.bind_ok.mpr ⟨n, ?_, ?_⟩
  · refine Checked.bind_ok.mpr ⟨(), Checked.require_ok.mpr ?_, ?_⟩
    · exact decide_eq_true (by rw [ByteArray.size_append]; omega)
    · rw [word_append tail _ hw]
      exact size
  · refine Checked.bind_ok.mpr ⟨(), Checked.require_ok.mpr ?_, ?_⟩
    · exact decide_eq_true (by rw [ByteArray.size_append]; omega)
    · rw [PacketReader.cut _ _ _ _ hb]
      exact returned

end SafeVote.Format2.HistoryWire

namespace SafeVote.Format2.DefinitionWire
open Profile HistoryWire

/-- A successful SVD1 packet consumes its entire input. No assumptions about
    its contained signatures or the validity of the election are needed. -/
theorem read_append {raw : Bytes} {s : Input} (ok : read raw = .ok s)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    read (raw ++ tail) = .error
      (if (raw ++ tail).size ≤ maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold read at ok ⊢
  by_cases small : (raw ++ tail).size ≤ maxBytes
  · obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_, header, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_, caps, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨⟨values, pos⟩, parsed, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_, eof, _⟩ := Checked.bind_ok.mp ok
    obtain ⟨room, magic⟩ := Bool.and_eq_true_iff.mp (Checked.require_ok.mp header)
    have enough := of_decide_eq_true room
    have longer : 20 ≤ (raw ++ tail).size := by rw [ByteArray.size_append]; omega
    have endPos := eq_of_beq (Checked.require_ok.mp eof)
    have trailing : (pos == (raw ++ tail).size) = false := by
      rw [beq_eq_false_iff_ne, ByteArray.size_append]; omega
    have stable := @word_append raw tail
    simp only [require, small, longer, decide_true, PacketReader.cut raw tail 0 4 (by omega),
      magic, Bool.and_self, stable 4 (by omega), stable 8 (by omega),
      stable 12 (by omega), stable 16 (by omega), Checked.require_ok.mp caps,
      fields_append parsed tail, bind, Except.bind, trailing, Bool.false_eq_true, ↓reduceIte]
  · simp only [require, small, decide_false, Bool.false_eq_true, ↓reduceIte]
    rfl

end SafeVote.Format2.DefinitionWire

namespace SafeVote.Format2.DefinitionReport
open Profile

/-- The original mode and pins still pass their checks. Framing rejects the
    longer input before any election evidence is rechecked. -/
theorem check_append {mode : UInt32} {definition election raw : Bytes} {report : String}
    (ok : check mode definition election raw = .ok report)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    check mode definition election (raw ++ tail) = .error
      (if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "invalid-wire" else "limits.exceeded") := by
  unfold check at ok ⊢
  obtain ⟨_, valid, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, pin, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, code, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, parsed, _⟩ := Checked.bind_ok.mp ok
  simp only [valid, pin, code, DefinitionWire.read_append parsed tail nonempty,
    Bind.bind, Except.bind]

/-- Exact refusal text at the public binary entry point. -/
theorem reply_append {mode : UInt32} {pin code : Digest} {raw : Bytes} {report : String}
    (ok : check mode pin.val code.val raw = .ok report)
    (tail : Bytes) (nonempty : 0 < tail.size) :
    reply mode (pin.val ++ code.val ++ raw ++ tail) =
      if (raw ++ tail).size ≤ DefinitionWire.maxBytes then "refuse invalid-wire"
      else "refuse limits.exceeded" := by
  rw [reply, ByteArray.append_assoc, respond_error
    (pin := pin) (code := code) (check_append ok tail nonempty)]
  split <;> rfl

end SafeVote.Format2.DefinitionReport
