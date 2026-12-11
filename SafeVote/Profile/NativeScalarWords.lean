import SafeVote.Profile.ScalarProduct
import SafeVote.Profile.ScalarPower

/-! # Native fixed-width scalar conversion

Model the eight-byte load and 64-bit destination indices of the native
arithmetic test adapter. Reconstruction is conditional on the numerical
backend contracts. The proof does not cover the C code, runtime or timing. -/

namespace SafeVote.Profile.NativeScalarWords
open FixedWords.Wide

/-- An eight-byte big-endian load, including the zero-extensions before shifting. -/
def pack (a b c d e f g h : UInt8) : UInt64 :=
  (a.toUInt64 <<< 56) ||| (b.toUInt64 <<< 48) ||| (c.toUInt64 <<< 40) ||| (d.toUInt64 <<< 32) |||
  (e.toUInt64 <<< 24) ||| (f.toUInt64 <<< 16) ||| (g.toUInt64 <<< 8) ||| h.toUInt64

private theorem half (a b c d : UInt8) :
    (ScalarWords.pack a b c d).toUInt64 =
      (a.toUInt64 <<< 24) ||| (b.toUInt64 <<< 16) ||| (c.toUInt64 <<< 8) ||| d.toUInt64 := by
  apply UInt64.toNat_inj.mp
  have := a.toNat_lt
  have := b.toNat_lt
  have := c.toNat_lt
  simp only [ScalarWords.pack, UInt32.toNat_toUInt64, UInt32.toNat_or, UInt32.toNat_shiftLeft,
    UInt8.toNat_toUInt32, UInt32.toNat_ofNat, UInt64.toNat_or, UInt64.toNat_shiftLeft,
    UInt8.toNat_toUInt64, UInt64.toNat_ofNat, Nat.reducePow, Nat.reduceMod, Nat.shiftLeft_eq]
  repeat' rw [Nat.mod_eq_of_lt (by omega)]

private theorem pack_eq (a b c d e f g h : UInt8) :
    pack a b c d e f g h =
      ((ScalarWords.pack a b c d).toUInt64 <<< 32) ||| (ScalarWords.pack e f g h).toUInt64 := by
  rw [half, half]
  simp only [pack, UInt64.shiftLeft_or,
    ← UInt64.shiftLeft_add (b := 24) (c := 32) (by decide) (by decide) (by decide),
    ← UInt64.shiftLeft_add (b := 16) (c := 32) (by decide) (by decide) (by decide),
    ← UInt64.shiftLeft_add (b := 8) (c := 32) (by decide) (by decide) (by decide), UInt64.or_assoc]
  rfl

/-- Source group i fills destination 3-i, with the low limb at index zero. -/
def group (x : Scalar256) (i : Nat) (hi : i < 4) : UInt64 :=
  pack (x.bytes[8 * i]'(by rw [x.size]; omega)) (x.bytes[8 * i + 1]'(by rw [x.size]; omega))
    (x.bytes[8 * i + 2]'(by rw [x.size]; omega)) (x.bytes[8 * i + 3]'(by rw [x.size]; omega))
    (x.bytes[8 * i + 4]'(by rw [x.size]; omega)) (x.bytes[8 * i + 5]'(by rw [x.size]; omega))
    (x.bytes[8 * i + 6]'(by rw [x.size]; omega)) (x.bytes[8 * i + 7]'(by rw [x.size]; omega))

def load (x : Scalar256) : List UInt64 :=
  List.ofFn fun j : Fin 4 => group x (3 - j.val) (by omega)

theorem word_at (x : Scalar256) (i : Nat) (hi : i < 4) :
    (load x)[3 - i]? = some (group x i hi) := by
  rw [load, List.getElem?_ofFn, dite_eq_left (by omega)]
  dsimp only
  simp only [show 3 - (3 - i) = i by omega]

private theorem pair_value (x : Scalar256) (j : Nat) (hj : j < 4) (hi lo : UInt32)
    (high : (ScalarWords.words x)[2 * j + 1]? = some hi)
    (low : (ScalarWords.words x)[2 * j]? = some lo) :
    ((hi.toUInt64 <<< 32) ||| lo.toUInt64) = (x.val >>> (64 * j)).toUInt64 := by
  rw [ScalarWords.words_eq, List.getElem?_eq_getElem (by rw [FixedWords.length_words]; omega)] at high low
  have fits : hi.toNat <<< 32 < 2 ^ 64 := by
    have := hi.toNat_lt
    rw [Nat.shiftLeft_eq]
    omega
  apply UInt64.toNat_inj.mp
  rw [UInt64.toNat_or, UInt64.toNat_shiftLeft, UInt32.toNat_toUInt64, UInt32.toNat_toUInt64,
    show (32 : UInt64).toNat % 64 = 32 by decide,
    Nat.mod_eq_of_lt fits, ← Nat.shiftLeft_add_eq_or_of_lt lo.toNat_lt, Nat.shiftLeft_eq,
    ← Option.some.inj high, ← Option.some.inj low,
    FixedWords.word_at _ _ _ (by omega), FixedWords.word_at _ _ _ (by omega),
    Nat.shiftRight_eq_div_pow, Nat.toUInt64_eq, UInt64.toNat_ofNat',
    show 32 * (2 * j + 1) = 64 * j + 32 by omega, show 32 * (2 * j) = 64 * j by omega,
    Nat.pow_add, ← Nat.div_div_eq_div_mul, show 2 ^ 64 = 2 ^ 32 * (2 ^ 32 : Nat) by decide,
    Nat.mod_mul]
  rw [Nat.add_comm, Nat.mul_comm _ (2 ^ 32)]

/-- The four loaded words agree with shifts and narrowing casts on the
    scalar's mathematical value, including leading zero bytes. -/
theorem load_eq (x : Scalar256) : load x = words x.val 4 := by
  apply List.ext_getElem (by simp [load, words])
  intro j hj _
  have h : j < 4 := by simpa [load] using hj
  let i := 3 - j
  have hi : i < 4 := by omega
  have high := ScalarWords.word_at x (2 * i) (by omega)
  have low := ScalarWords.word_at x (2 * i + 1) (by omega)
  simp only [show 7 - 2 * i = 2 * j + 1 by omega, show 7 - (2 * i + 1) = 2 * j by omega,
    show 4 * (2 * i + 1) = 8 * i + 4 by omega, show 4 * (2 * i) = 8 * i by omega,
    Nat.add_assoc, Nat.reduceAdd] at high low
  simp only [load, List.getElem_ofFn, words, List.getElem_map, List.getElem_range]
  unfold group
  rw [pack_eq]
  exact pair_value x j h _ _ high low

/-- The big-endian bytes retain their exact scalar value before any call
    to the numerical backend. -/
theorem assemble_load (x : Scalar256) : assemble (load x) = x.val := by
  rw [load_eq, roundtrip_iff]
  exact Nat.lt_trans x.lt q_fits

/-- The native exponentiation call uses the existing four-word contract. -/
theorem assemble_power {exp : List UInt64 → List UInt64 → List UInt64 → List UInt64}
    (powers : PowerContract exp) {a : Nat} (ha : a < p) (x : Scalar256) :
    assemble (exp (words p 64) (words a 64) (load x)) = Scalar256.power a x := by
  rw [load_eq, Scalar256.power_eq]
  exact FixedWords.Wide.assemble_power powers ha (Nat.le_of_lt x.lt)

/-- Numerical contracts for the native wide multiply and reduction. Each
    4096-bit residue takes 64 limbs and the unreduced product takes 128. -/
def MulContract (multiply : List UInt64 → List UInt64 → List UInt64) : Prop :=
  ∀ u v, u.length = 64 → v.length = 64 →
    multiply u v = words (assemble u * assemble v) 128

def ReduceContract (reduce : List UInt64 → List UInt64 → List UInt64) : Prop :=
  ∀ m wide, m.length = 64 → wide.length = 128 →
    1 < assemble m → assemble m % 2 = 1 →
    (reduce m wide).length = 64 ∧ assemble (reduce m wide) = assemble wide % assemble m

private theorem odd : p % 2 = 1 := by
  have bit := congrArg UInt32.toNat FixedWords.context_guards.2
  rw [UInt32.toNat_and, UInt32.toNat_one, Nat.and_one_is_mod, Nat.toUInt32_eq,
    UInt32.toNat_ofNat', Nat.mod_mod_of_dvd _ (by decide : 2 ∣ 2 ^ 32)] at bit
  exact bit

private theorem modulus_eq : assemble (words p 64) = p := by
  rw [bridge]
  exact (FixedWords.guarded_inputs FixedWords.context_guards.1 p_pos
    (by decide : (0 : Nat).log2 < 256)).1

private theorem power_length {exp : List UInt64 → List UInt64 → List UInt64 → List UInt64}
    (powers : PowerContract exp) {a : Nat} (ha : a < p) (x : Scalar256) :
    (exp (words p 64) (words a 64) (load x)).length = 64 := by
  rw [load_eq]
  have h := powers (words p 64) (words a 64) (words x.val 4)
    (by simp [words]) (by simp [words]) (by simp [words])
  have base := Nat.lt_trans ha ((roundtrip_iff _ _).mp modulus_eq)
  have fits : x.val < 2 ^ 256 := Nat.lt_trans x.lt q_fits
  rw [modulus_eq, (roundtrip_iff _ 64).mpr base, (roundtrip_iff _ 4).mpr fits] at h
  exact (h one_lt_p odd ha fits).1

set_option exponentiation.threshold 8192 in
/-- Both scalar calls feed the full product into reduction, including
    when either scalar is zero. Only the reduced result is reconstructed. -/
theorem assemble_product {exp : List UInt64 → List UInt64 → List UInt64 → List UInt64}
    {multiply reduce : List UInt64 → List UInt64 → List UInt64}
    (powers : PowerContract exp) (wide : MulContract multiply) (modular : ReduceContract reduce)
    {a b : Nat} (ha : a < p) (hb : b < p) (x y : Scalar256) :
    let m := words p 64
    let u := exp m (words a 64) (load x)
    let v := exp m (words b 64) (load y)
    assemble (reduce m (multiply u v)) = Scalar256.powerProduct a x b y := by
  dsimp only
  rw [wide _ _ (power_length powers ha x) (power_length powers hb y),
    assemble_power powers ha, assemble_power powers hb, Scalar256.power_eq, Scalar256.power_eq,
    Scalar256.powerProduct_eq]
  have h := modular (words p 64) (words (power a x.val * power b y.val) 128)
    (by simp [words]) (by simp [words])
  rw [modulus_eq, (roundtrip_iff _ 128).mpr
    (ScalarProduct.product_fits (power_lt a x.val) (power_lt b y.val))] at h
  exact (h one_lt_p odd).2

end SafeVote.Profile.NativeScalarWords
