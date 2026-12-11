import SafeVote.Profile.ScalarWords
import SafeVote.Profile.Group

/-! # Product of two powers with 32-byte scalar inputs

The numerical model keeps both power results in 128-word buffers until
after the wide multiply and reduction. Only the final residue goes through
the adapter's reconstruction step. The arithmetic contracts do not establish
how the foreign code, buffers, compiler or runtime behave. -/

namespace SafeVote.Profile.ScalarProduct
open FixedWords

/-- The low 256 words written by `Hacl_Bignum4096_32_mul`. We prove below
    that no higher words are needed for the product of two residues. -/
def MulContract (multiply : List UInt32 → List UInt32 → List UInt32) : Prop :=
  ∀ u v, u.length = 128 → v.length = 128 →
    multiply u v = words (assemble u * assemble v) 256

/-- The first argument represents the modulus in the precomputed context
    of `Hacl_Bignum4096_32_mod_precomp`. -/
def ReduceContract (reduce : List UInt32 → List UInt32 → List UInt32) : Prop :=
  ∀ m wide, m.length = 128 → wide.length = 256 →
    1 < assemble m → assemble m % 2 = 1 →
    (reduce m wide).length = 128 ∧ assemble (reduce m wide) = assemble wide % assemble m

/-- The two separate scalar exponent buffers feed the same modulus context. -/
def product (exp : List UInt32 → List UInt32 → List UInt32 → List UInt32)
    (multiply reduce : List UInt32 → List UInt32 → List UInt32)
    (a b : Nat) (x y : Scalar256) : List UInt32 :=
  let modulus := words p 128
  let u := exp modulus (words a 128) (ScalarWords.words x)
  let v := exp modulus (words b 128) (ScalarWords.words y)
  reduce modulus (multiply u v)

private theorem modulus_eq : assemble (words p 128) = p :=
  (guarded_inputs context_guards.1 p_pos (by decide : (0 : Nat).log2 < 256)).1

private theorem odd : p % 2 = 1 := by
  have bit := congrArg UInt32.toNat context_guards.2
  rw [UInt32.toNat_and, UInt32.toNat_one, Nat.and_one_is_mod, Nat.toUInt32_eq,
    UInt32.toNat_ofNat', Nat.mod_mod_of_dvd _ (by decide : 2 ∣ 2 ^ 32)] at bit
  exact bit

set_option exponentiation.threshold 8192 in
/-- Even before reduction the entire product fits in 256 32-bit words. -/
theorem product_fits {u v : Nat} (hu : u < p) (hv : v < p) : u * v < 2 ^ (32 * 256) := by
  have fits := (roundtrip_iff p 128).mp modulus_eq
  rw [show 32 * 256 = 32 * 128 + 32 * 128 by rfl, Nat.pow_add]
  exact Nat.mul_lt_mul_of_lt_of_lt (Nat.lt_trans hu fits) (Nat.lt_trans hv fits)

private theorem power_length {exp : List UInt32 → List UInt32 → List UInt32 → List UInt32}
    (spec : PowerContract exp) {a : Nat} (ha : a < p) (x : Scalar256) :
    (exp (words p 128) (words a 128) (ScalarWords.words x)).length = 128 := by
  rw [ScalarWords.words_eq, power_eq (e := x.val) spec ha (Nat.lt_trans x.lt q_fits), length_words]

set_option exponentiation.threshold 8192 in
/-- The reduction sees the full product and returns the canonical residue
    in exactly 128 words. Neither scalar needs to be nonzero. -/
theorem product_eq {exp : List UInt32 → List UInt32 → List UInt32 → List UInt32}
    {multiply reduce : List UInt32 → List UInt32 → List UInt32}
    (powers : PowerContract exp) (wide : MulContract multiply) (modular : ReduceContract reduce)
    {a b : Nat} (ha : a < p) (hb : b < p) (x y : Scalar256) :
    product exp multiply reduce a b x y = words (mul (power a x.val) (power b y.val)) 128 := by
  simp only [product]
  rw [wide _ _ (power_length powers ha x) (power_length powers hb y),
    ScalarWords.assemble_power powers ha, ScalarWords.assemble_power powers hb]
  have h := modular (words p 128) (words (power a x.val * power b y.val) 256)
    (length_words ..) (length_words ..)
  rw [modulus_eq, (roundtrip_iff _ 256).mpr
    (product_fits (power_lt a x.val) (power_lt b y.val))] at h
  obtain ⟨len, eq⟩ := h one_lt_p odd
  have out := words_assemble (reduce (words p 128) (words (power a x.val * power b y.val) 256))
  rw [eq, len] at out
  exact out.symm

set_option exponentiation.threshold 4096 in
/-- Exact reconstructed group product under the three numerical contracts. -/
theorem assemble_product {exp : List UInt32 → List UInt32 → List UInt32 → List UInt32}
    {multiply reduce : List UInt32 → List UInt32 → List UInt32}
    (powers : PowerContract exp) (wide : MulContract multiply) (modular : ReduceContract reduce)
    {a b : Nat} (ha : a < p) (hb : b < p) (x y : Scalar256) :
    assemble (product exp multiply reduce a b x y) = mul (power a x.val) (power b y.val) := by
  rw [product_eq powers wide modular ha hb, roundtrip_iff]
  exact Nat.lt_trans (mul_lt ..) ((roundtrip_iff _ _).mp modulus_eq)

end SafeVote.Profile.ScalarProduct
