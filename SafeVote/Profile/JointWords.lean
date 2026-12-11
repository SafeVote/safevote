import SafeVote.Profile.FixedWords
import SafeVote.Profile.Group
import SafeVote.Profile.Joint

/-! # Fixed-width joint exponentiation of public responses

This models the field values as ordinary residues. It does not verify the
Montgomery representation, foreign calls, memory accesses or compiled code.
Both digits and the branch on zero are public. -/

namespace SafeVote.Profile.JointWords
open FixedWords

/-- Window k starts at bit 2*k in a little-endian array of 32-bit words. -/
def digit (xs : List UInt32) (k : Nat) : Nat :=
  let bit := 2 * k
  ((xs[bit / 32]! >>> (bit % 32).toUInt32) &&& 3).toNat

/-- The shift stays within one of the eight words, including the top window. -/
theorem digit_eq (x k : Nat) (hk : k < 128) :
    digit (words x 8) k = x / 4^k % 4 := by
  have hi : 2 * k / 32 < 8 := by omega
  have lo : 2 * k % 32 ≤ 30 := by omega
  rw [digit, getElem!_pos _ _ (by rw [length_words]; exact hi),
    UInt32.toNat_and, UInt32.toNat_shiftRight, word_at x 8 _ hi, Nat.toUInt32_eq,
    UInt32.toNat_ofNat', Nat.mod_eq_of_lt (show 2 * k % 32 < 2^32 by omega),
    Nat.mod_eq_of_lt (show 2 * k % 32 < 32 by omega), Nat.shiftRight_eq_div_pow,
    show (3 : UInt32).toNat = 2^2 - 1 by decide, Nat.and_two_pow_sub_one_eq_mod]
  have split : (2:Nat)^32 = 2^(2*k%32) * 2^(32 - 2*k%32) := by
    rw [← Nat.pow_add, Nat.add_sub_of_le (by omega)]
  rw [split, Nat.mod_mul_right_div_self, Nat.mod_mod_of_dvd _ (Nat.pow_dvd_pow 2 (by omega)),
    Nat.div_div_eq_div_mul, ← Nat.pow_add, Nat.div_add_mod, Nat.pow_mul]

private def small (a : Nat) : Nat → Nat
  | 0 => 1
  | 1 => a
  | 2 => mul a a
  | _ => mul a (mul a a)

private theorem small_eq {a i : Nat} (ha : a < p) (hi : i < 4) :
    small a i = power a i := by
  have sq : mul a a = power a 2 := by simpa only [power_one ha] using power_add a 1 1
  have h : i = 0 ∨ i = 1 ∨ i = 2 ∨ i = 3 := by omega
  rcases h with rfl | rfl | rfl | rfl
  · exact (power_zero _).symm
  · exact (power_one ha).symm
  · exact sq
  · change mul a (mul a a) = power a 3
    rw [sq]
    simpa only [power_one ha] using power_add a 1 2

/-- The two axes hold each base, its square and its cube. Products fill the
    interior. A dummy zero at index zero makes a missed skip observable. -/
def table (a b : Nat) : Array Nat :=
  (Array.range 16).map fun index =>
    let i := index / 4
    let j := index % 4
    if index = 0 then 0 else if i = 0 then small b j else if j = 0 then small a i
    else mul (small a i) (small b j)

theorem table_eq {a b i j : Nat} (ha : a < p) (hb : b < p) (hi : i < 4) (hj : j < 4)
    (used : ¬(i = 0 ∧ j = 0)) :
    (table a b)[4*i+j]! = mul (power a i) (power b j) := by
  rw [getElem!_pos _ _ (by simp [table]; omega)]
  simp only [table, Array.getElem_map, Array.getElem_range, ite_eq_right (show 4*i+j ≠ 0 by omega),
    show (4*i+j)/4 = i by omega, show (4*i+j)%4 = j by omega, small_eq ha hi, small_eq hb hj]
  split
  · subst i
    rw [power_zero, one_mul (power_lt ..)]
  · split
    · subst j
      rw [power_zero, mul_one (power_lt ..)]
    · rfl

private def step (t : Array Nat) (x y : List UInt32) (acc k : Nat) : Nat :=
  let sq := mul acc acc
  let r := mul sq sq
  let i := digit x k
  let j := digit y k
  if i = 0 ∧ j = 0 then r else mul r t[4*i+j]!

/-- Two squarings at each offset 254, 252, ..., 0, including leading zeros. -/
def scan (a b : Nat) (x y : List UInt32) : Nat :=
  (List.range 128).reverse.foldl (step (table a b) x y) 1

private def pair (a b u v : Nat) := mul (power a u) (power b v)

private theorem pair_add (a b u v i j : Nat) :
    mul (pair a b u v) (pair a b i j) = pair a b (u+i) (v+j) := by
  rw [pair, pair, pair, mul_mul_mul_comm, power_add, power_add]

/-- After the n highest windows the remaining k windows have been divided out. -/
private theorem scan_prefix {a b u v : Nat} (ha : a < p) (hb : b < p)
    (hu : u < 4^128) (hv : v < 4^128) (k n : Nat) (h : k + n = 128) :
    (List.range' k n).reverse.foldl (step (table a b) (words u 8) (words v 8)) 1 =
      pair a b (u / 4^k) (v / 4^k) := by
  induction n generalizing k with
  | zero =>
    simp only [Nat.add_zero] at h
    subst k
    rw [Nat.div_eq_of_lt hu, Nat.div_eq_of_lt hv, pair, power_zero, power_zero, mul_one one_lt_p]
    rfl
  | succ n ih =>
    have hk : k < 128 := by omega
    rw [List.range'_succ, List.reverse_cons, List.foldl_append, ih (k+1) (by omega)]
    simp only [List.foldl_cons, List.foldl_nil, step, digit_eq _ _ hk, pair_add, Nat.pow_succ,
      ← Nat.div_div_eq_div_mul]
    split
    · congr 1 <;> omega
    · rename_i used
      rw [table_eq ha hb (by omega) (by omega) used]
      unfold pair
      rw [mul_mul_mul_comm, power_add, power_add]
      congr 2 <;> omega

/-- Covers the entire fast exponent range, including zero and the maximum 256-bit value. -/
theorem scan_eq {a b u v : Nat} (ha : a < p) (hb : b < p)
    (hu : u < 2^256) (hv : v < 2^256) :
    scan a b (words u 8) (words v 8) = mul (power a u) (power b v) := by
  rw [scan, List.range_eq_range', scan_prefix ha hb hu hv 0 128 rfl, Nat.pow_zero, Nat.div_one,
    Nat.div_one, pair]

theorem scan_eq_joint {a b : Nat} (ha : a < p) (hb : b < p) (s : Response)
    (hv : s.v < 2^256) (hc : s.c < 2^256) :
    scan a b (words s.v 8) (words s.c 8) = PublicProof.joint a b s := by
  rw [← PublicProof.product_eq_joint, PublicProof.product, scan_eq ha hb hv hc]

end SafeVote.Profile.JointWords
