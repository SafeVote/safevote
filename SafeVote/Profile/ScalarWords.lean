import SafeVote.Profile.FixedWords
import SafeVote.Profile.Scalar256

/-! # The scalar buffer in `safevote_power_bytes`

Model the 32-bit shifts, bitwise unions and destination indices used in
`wasm/benchmark-hacl.c`. The results concern this numerical model. They
leave the actual C calls, memory representation and timing outside the proof. -/

namespace SafeVote.Profile.ScalarWords

/-- One four-byte group, starting with its most significant byte. -/
def pack (a b c d : UInt8) : UInt32 :=
  (a.toUInt32 <<< 24) ||| (b.toUInt32 <<< 16) ||| (c.toUInt32 <<< 8) ||| d.toUInt32

private theorem pack_eq (a b c d : UInt8) :
    (pack a b c d).toNat = ((a.toNat * 256 + b.toNat) * 256 + c.toNat) * 256 + d.toNat := by
  have ha := a.toNat_lt
  have hb := b.toNat_lt
  have hc := c.toNat_lt
  have hd := d.toNat_lt
  simp only [pack, UInt32.toNat_or, UInt32.toNat_shiftLeft, UInt8.toNat_toUInt32,
    UInt32.toNat_ofNat, Nat.reducePow, Nat.reduceMod, Nat.or_assoc]
  rw [Nat.mod_eq_of_lt (by rw [Nat.shiftLeft_eq]; omega),
      Nat.mod_eq_of_lt (by rw [Nat.shiftLeft_eq]; omega),
      Nat.mod_eq_of_lt (by rw [Nat.shiftLeft_eq]; omega)]
  rw [← Nat.shiftLeft_add_eq_or_of_lt hd,
      ← Nat.shiftLeft_add_eq_or_of_lt (i := 16) (by rw [Nat.shiftLeft_eq]; omega),
      ← Nat.shiftLeft_add_eq_or_of_lt (by simp only [Nat.shiftLeft_eq]; omega)]
  simp only [Nat.shiftLeft_eq]
  omega

private def groups : List UInt8 → List UInt32
  | a :: b :: c :: d :: xs => pack a b c d :: groups xs
  | _ => []

/-- The adapter writes the first group to the last exponent word. -/
def words (x : Scalar256) : List UInt32 := (groups x.bytes.data.toList).reverse

private theorem groups_at (xs : List UInt8) (i : Nat) (h : 4 * i + 3 < xs.length) :
    (groups xs)[i]? = some (pack xs[4 * i] xs[4 * i + 1] xs[4 * i + 2] xs[4 * i + 3]) := by
  induction i generalizing xs with
  | zero =>
    rcases xs with _ | ⟨a, _ | ⟨b, _ | ⟨c, _ | ⟨d, xs⟩⟩⟩⟩ <;> first | rfl | simp at h
  | succ i ih =>
    rcases xs with _ | ⟨a, _ | ⟨b, _ | ⟨c, _ | ⟨d, xs⟩⟩⟩⟩ <;>
      simp only [List.length_nil, List.length_cons] at h <;> try omega
    rw [groups, List.getElem?_cons_succ, ih xs (by omega)]
    rfl

private theorem groups_fold (xs : List UInt8) (n acc : Nat) (h : xs.length = 4 * n) :
    (groups xs).length = n ∧
    (groups xs).foldl (fun a w => (a <<< 32) + w.toNat) acc =
      xs.foldl (fun a b => a * 256 + b.toNat) acc := by
  induction n generalizing xs acc with
  | zero =>
    have empty : xs = [] := List.eq_nil_of_length_eq_zero (by omega)
    subst xs
    exact ⟨rfl, rfl⟩
  | succ n ih =>
    rcases xs with _ | ⟨a, _ | ⟨b, _ | ⟨c, _ | ⟨d, xs⟩⟩⟩⟩ <;>
      simp only [List.length_nil, List.length_cons] at h <;> try omega
    rw [groups, List.length_cons, List.foldl_cons]
    obtain ⟨len, fold⟩ := ih xs ((acc <<< 32) + (pack a b c d).toNat) (by omega)
    refine ⟨congrArg Nat.succ len, ?_⟩
    have step : (acc <<< 32) + (pack a b c d).toNat =
        (((acc * 256 + a.toNat) * 256 + b.toNat) * 256 + c.toNat) * 256 + d.toNat := by
      rw [Nat.shiftLeft_eq, pack_eq]
      omega
    rw [fold]
    simp only [step, List.foldl_cons]

private theorem layout (x : Scalar256) :
    (groups x.bytes.data.toList).length = 8 ∧ FixedWords.assemble (words x) = x.val := by
  rw [words, FixedWords.assemble, List.reverse_reverse, Scalar256.val, num, ← Array.foldl_toList]
  exact groups_fold _ 8 0 (by simp [x.size])

theorem length_words (x : Scalar256) : (words x).length = 8 := by
  rw [words, List.length_reverse, (layout x).1]

/-- Source bytes at offsets 4*i through 4*i+3 fill destination word 7-i. -/
theorem word_at (x : Scalar256) (i : Nat) (hi : i < 8) :
    (words x)[7 - i]? = some (pack
      (x.bytes[4 * i]'(by rw [x.size]; omega))
      (x.bytes[4 * i + 1]'(by rw [x.size]; omega))
      (x.bytes[4 * i + 2]'(by rw [x.size]; omega))
      (x.bytes[4 * i + 3]'(by rw [x.size]; omega))) := by
  have len := (layout x).1
  rw [words, List.getElem?_reverse (by rw [len]; omega),
    show (groups x.bytes.data.toList).length - 1 - (7 - i) = i by omega,
    groups_at _ _ (by simp only [Array.length_toList, ByteArray.size_data, x.size]; omega)]
  simp only [Array.getElem_toList, ByteArray.getElem_eq_getElem_data]

/-- The complete eight-word buffer agrees with the numerical conversion. -/
theorem words_eq (x : Scalar256) : words x = FixedWords.words x.val 8 := by
  have eq := FixedWords.words_assemble (words x)
  rw [length_words, (layout x).2] at eq
  exact eq.symm

/-- Conditional on the same arithmetic contract as the scalar power path. -/
theorem assemble_power {run : List UInt32 → List UInt32 → List UInt32 → List UInt32}
    (spec : FixedWords.PowerContract run) {a : Nat} (base : a < p) (x : Scalar256) :
    FixedWords.assemble (run (FixedWords.words p 128) (FixedWords.words a 128) (words x)) =
      power a x.val := by
  rw [words_eq]
  exact FixedWords.assemble_power spec base (Nat.le_of_lt x.lt)

end SafeVote.Profile.ScalarWords
