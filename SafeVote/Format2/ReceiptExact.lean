import SafeVote.Format2.Receipt
import SafeVote.Profile.FixedDecode

/-! Exact framing of a private receipt lookup. The byte limit depends on the
    record family. Every family uses the same selector and independent pins. -/
namespace SafeVote.Format2.Receipt
open Profile

private theorem digest_eq {bytes : Bytes} {d : Digest} :
    DefinitionReport.digest bytes = .ok d ↔ bytes = d.val := by
  unfold DefinitionReport.digest
  split
  · simp only [Except.ok.injEq, Subtype.ext_iff]
  · constructor
    · intro h
      cases h
    · intro h
      subst bytes
      exact False.elim (by simp_all [d.property])

/-- An accepted selector consumes exactly 32 tracker bytes, a four-byte
    big-endian revision in 1–256 and the entire nonempty record. Conversely,
    every such request within its profile's budget reads back unchanged. -/
theorem requestBounded_iff {limit : Nat} {pin code input : Bytes} {q : Request} :
    requestBounded limit pin code input = .ok q ↔
      pin = q.pin.val ∧ code = q.code.val ∧
      input = q.tracker.val ++ fixed 4 q.revision.toNat ++ q.record ∧
      0 < q.revision.toNat ∧ q.revision.toNat ≤ 256 ∧
      0 < q.record.size ∧ 36 + q.record.size ≤ limit := by
  constructor
  · intro ok
    unfold requestBounded at ok
    obtain ⟨_, bound, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_, room, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨p,hp,ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨e,he,ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨t,ht,ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_,rev,ok⟩ := Checked.bind_ok.mp ok
    have hb := of_decide_eq_true (Checked.require_ok.mp bound)
    have hr := of_decide_eq_true (Checked.require_ok.mp room)
    have valid := Checked.require_ok.mp rev
    simp only [Bool.and_eq_true, decide_eq_true_eq] at valid
    have same := Checked.pure_ok.mp ok
    subst q
    have exactWord : (HistoryWire.word input 32).toUInt64.toNat = HistoryWire.word input 32 := by
      rw [Nat.toUInt64_eq, UInt64.toNat_ofNat', Nat.mod_eq_of_lt (by omega)]
    refine ⟨digest_eq.mp hp, digest_eq.mp he, ?_⟩
    dsimp only
    rw [exactWord, ByteArray.size_extract]
    refine ⟨?_,valid.1,valid.2,by omega,by omega⟩
    have field := fixed_num (input.extract 32 36)
    rw [show (input.extract 32 36).size = 4 by rw [ByteArray.size_extract]; omega] at field
    rw [← digest_eq.mp ht, HistoryWire.word, show 32 + 4 = 36 by rfl, field,
      ByteArray.extract_append_extract, show max 32 36 = 36 by decide,
      ByteArray.extract_append_extract,
      show min (min 0 32) 36 = 0 by decide, show max 36 input.size = input.size by omega,
      ByteArray.extract_zero_size]
  · rintro ⟨rfl,rfl,rfl,lo,hi,nonempty,bound⟩
    let input := q.tracker.val ++ fixed 4 q.revision.toNat ++ q.record
    have length : input.size = 36 + q.record.size := by
      simp only [input, ByteArray.size_append, q.tracker.property, fixed_size]
    have tracker : input.extract 0 32 = q.tracker.val := by
      rw [show input = q.tracker.val ++ (fixed 4 q.revision.toNat ++ q.record)
        from ByteArray.append_assoc, ByteArray.extract_append_eq_left q.tracker.property.symm]
    have rev : HistoryWire.word input 32 = q.revision.toNat := by
      have cut := ByteArray.extract_append_size_add (a := q.tracker.val)
        (b := fixed 4 q.revision.toNat ++ q.record) (i := 0) (j := 4)
      rw [Nat.add_zero, q.tracker.property, ByteArray.extract_append_eq_left (fixed_size ..).symm,
        ← ByteArray.append_assoc] at cut
      rw [HistoryWire.word, show input.extract 32 (32 + 4) = fixed 4 q.revision.toNat from cut,
        num_fixed (by omega)]
    have record : input.extract 36 input.size = q.record :=
      ByteArray.extract_append_eq_right
        (by rw [ByteArray.size_append, q.tracker.property, fixed_size]) ByteArray.size_append
    change requestBounded limit q.pin.val q.code.val input = .ok q
    unfold requestBounded
    refine Checked.bind_ok.mpr ⟨(),Checked.require_ok.mpr (decide_eq_true (by omega)),?_⟩
    refine Checked.bind_ok.mpr ⟨(),Checked.require_ok.mpr (decide_eq_true (by omega)),?_⟩
    refine Checked.bind_ok.mpr ⟨q.pin,digest_eq.mpr rfl,?_⟩
    refine Checked.bind_ok.mpr ⟨q.code,digest_eq.mpr rfl,?_⟩
    refine Checked.bind_ok.mpr ⟨q.tracker,digest_eq.mpr tracker,?_⟩
    simp only [rev,record]
    refine Checked.bind_ok.mpr ⟨(),Checked.require_ok.mpr (by simp [lo, hi]),?_⟩
    exact Checked.pure_ok.mpr (by simp)

end SafeVote.Format2.Receipt
