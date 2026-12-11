import SafeVote.Cbor.Codec

/-! # Fixed-width comparison of private option names

Prepare each validated token once as a length byte, its UTF-8 bytes and
zero padding. The comparison treats the length byte like any other byte,
visiting all 65 positions even after a difference. -/

namespace SafeVote.Format2.ChoiceName

structure Key where
  bytes : ByteArray
  size : bytes.size = 65

private theorem bound (t : Cbor.Token) : t.val.toUTF8.size ≤ 64 := by
  have h := t.property
  simp only [Cbor.isToken, Bool.and_eq_true, decide_eq_true_eq] at h
  exact h.1.2

private def encode (b : ByteArray) : ByteArray :=
  ByteArray.mk #[b.size.toUInt8] ++ b ++ ByteArray.mk (Array.replicate (64 - b.size) 0)

def prepare (t : Cbor.Token) : Key :=
  ⟨encode t.val.toUTF8, by
    have h := bound t
    rw [encode, ByteArray.size_append, ByteArray.size_append]
    change 1 + t.val.toUTF8.size + (Array.replicate (64 - t.val.toUTF8.size) (0 : UInt8)).size = 65
    rw [Array.size_replicate]
    omega⟩

private theorem injective {a b : ByteArray} (ha : a.size ≤ 64) (hb : b.size ≤ 64)
    (h : encode a = encode b) : a = b := by
  have same := congrArg (fun v => v.data.toList) h
  simp [encode] at same
  have len := congrArg UInt8.toNat same.1
  simp only [UInt8.toNat_ofNat'] at len
  have eq : a.size = b.size := by omega
  have tail := congrArg (List.take a.size) same.2
  apply ByteArray.ext
  apply Array.toList_inj.mp
  simpa [List.take_append, eq] using tail

private def get (a : Key) (i : Nat) (h : i < 65) : UInt8 :=
  a.bytes[i]'(by rw [a.size]; exact h)

private def scan (a b : Key) : (n : Nat) → n ≤ 65 → UInt8 → UInt8
  | 0, _, acc => acc
  | n+1, h, acc =>
    scan a b n (Nat.le_of_succ_le h) (acc ||| (get a n h ^^^ get b n h))

def equal (a b : Key) : Bool := scan a b 65 (by decide) 0 == 0

private theorem scan_zero (a b : Key) (n : Nat) (h : n ≤ 65) (acc : UInt8) :
    scan a b n h acc = 0 ↔ acc = 0 ∧
      ∀ i (hi : i < n), get a i (Nat.lt_of_lt_of_le hi h) = get b i (Nat.lt_of_lt_of_le hi h) := by
  induction n generalizing acc with
  | zero => simp [scan]
  | succ n ih =>
    rw [scan, ih, UInt8.or_eq_zero_iff, UInt8.xor_eq_zero_iff]
    constructor
    · rintro ⟨⟨zero, last⟩, prior⟩
      refine ⟨zero, fun i hi => ?_⟩
      by_cases eq : i = n
      · subst i; exact last
      · exact prior i (by omega)
    · rintro ⟨zero, all⟩
      exact ⟨⟨zero, all n (by omega)⟩, fun i hi => all i (by omega)⟩

private theorem equal_iff (a b : Key) : equal a b = true ↔ a.bytes = b.bytes := by
  rw [equal, beq_iff_eq, scan_zero]
  constructor
  · intro h
    apply ByteArray.ext_getElem (a.size.trans b.size.symm)
    intro i hi _
    rw [a.size] at hi
    exact h.2 i hi
  · intro h
    exact ⟨rfl, fun i hi => by simp [get, h]⟩

theorem equal_prepare (a b : Cbor.Token) : equal (prepare a) (prepare b) = (a == b) := by
  rw [Bool.eq_iff_iff, equal_iff, beq_iff_eq]
  constructor
  · intro h
    have bytes := injective (bound a) (bound b) h
    apply Subtype.ext
    exact String.toByteArray_inj.mp bytes
  · rintro rfl; rfl

end SafeVote.Format2.ChoiceName
