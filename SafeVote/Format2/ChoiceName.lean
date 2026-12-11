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

-- Updating the shared template makes a private copy. The token fits
-- in the remaining 64 bytes, so copying it never needs to grow the key.
private def blank : ByteArray := ByteArray.mk (Array.replicate 65 0)

private def encode (b : ByteArray) : ByteArray :=
  b.copySlice 0 (blank.set 0 b.size.toUInt8 (by decide)) 1 b.size

private theorem encode_eq (b : ByteArray) :
    encode b = ByteArray.mk #[b.size.toUInt8] ++ b ++ ByteArray.mk (Array.replicate (64 - b.size) 0) := by
  apply ByteArray.ext
  simp [encode, blank, ByteArray.copySlice, Array.extract_set, Nat.add_comm 1, ← ByteArray.size_data]

def prepare (t : Cbor.Token) : Key :=
  ⟨encode t.val.toUTF8, by
    have h := bound t
    rw [encode_eq, ByteArray.size_append, ByteArray.size_append]
    change 1 + t.val.toUTF8.size + (Array.replicate (64 - t.val.toUTF8.size) (0 : UInt8)).size = 65
    rw [Array.size_replicate]
    omega⟩

private theorem injective {a b : ByteArray} (ha : a.size ≤ 64) (hb : b.size ≤ 64)
    (h : encode a = encode b) : a = b := by
  have same := congrArg (fun v => v.data.toList) h
  simp [encode_eq] at same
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

-- A block folds positions i+n-1 down to i. Inlining the six doublings
-- exposes the constant byte offsets to the native compiler.
private abbrev Block (n : Nat) := (i : Nat) → i + n ≤ 65 → UInt8 → UInt8

@[inline] private def twice {n : Nat} (f : Block n) : Block (n + n) :=
  fun i h acc => f i (by omega) (f (i + n) (by omega) acc)

def equal (a b : Key) : Bool :=
  let one : Block 1 := fun i h acc => acc ||| (get a i h ^^^ get b i h)
  let eight := twice (twice (twice one))
  let sixtyFour := twice (twice (twice eight))
  sixtyFour 0 (by decide) (one 64 (by decide) 0) == 0

-- Definitional equality unfolds all 65 steps of the reference scan.
set_option maxRecDepth 2048 in
private theorem equal_eq_scan (a b : Key) :
    equal a b = (scan a b 65 (by decide) 0 == 0) := rfl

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
  rw [equal_eq_scan, beq_iff_eq, scan_zero]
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
