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

/-! ## Public Wasm adapter using Hacl_GenericField32

These relations describe successful calls with the same live modulus-p
context in `wasm/benchmark-hacl.c`. Buffers are snapshots of limb values.
The C loads/stores, memcpy, lifetime and separation of storage, context
initialization, and correspondence of extracted code to its F* contract
remain foreign-code obligations. No field operations execute in this model. -/

namespace GenericField32

abbrev Buffer := List UInt32

/-- Montgomery encoding for 128 little-endian 32-bit limbs. Both the represented
    ordinary residue and the stored Montgomery residue are canonical. -/
def Represents (buf : Buffer) (a : Nat) : Prop :=
  buf.length = 128 ∧ a < p ∧ assemble buf = mul a (2 ^ 4096)

/-- Input and output snapshots at the five named HACL* calls. -/
structure Calls where
  toField : Buffer → Buffer → Prop
  one : Buffer → Prop
  sqr : Buffer → Buffer → Prop
  mulField : Buffer → Buffer → Buffer → Prop
  fromField : Buffer → Buffer → Prop

/-- Numerical parts of the `bn_{to,from}_field_st` and `bn_field_{one,sqr,mul}_st`
    contracts from Hacl.Bignum.MontArithmetic at the pinned revision f5572590.
    The square and multiplication include Montgomery reduction. -/
structure Contract (f : Calls) : Prop where
  toField : ∀ {u r}, u.length = 128 → assemble u < p → f.toField u r → Represents r (assemble u)
  one : ∀ {r}, f.one r → Represents r 1
  sqr : ∀ {u r a}, Represents u a → f.sqr u r → Represents r (mul a a)
  mulField : ∀ {u v r a b}, Represents u a → Represents v b → f.mulField u v r →
    Represents r (mul a b)
  fromField : ∀ {u r a}, Represents u a → f.fromField u r → r.length = 128 ∧ assemble r = a

/-- The two axes use strides 4 and 1. The nine interior slots are filled
    only after both axes. Slot zero has no initialization requirement. -/
structure TableWrites (f : Calls) (a b : Nat) (t : Array Buffer) : Prop where
  size : t.size = 16
  left : f.toField (words a 128) t[4]!
  right : f.toField (words b 128) t[1]!
  squares : ∀ k, k = 1 ∨ k = 4 → f.sqr t[k]! t[2*k]!
  cubes : ∀ k, k = 1 ∨ k = 4 → f.mulField t[k]! t[2*k]! t[3*k]!
  interior : ∀ i j, 0 < i → i < 4 → 0 < j → j < 4 →
    f.mulField t[4*i]! t[j]! t[4*i+j]!

private theorem load {a : Nat} (ha : a < p) : assemble (words a 128) = a :=
  (guarded_inputs context_guards.1 ha (by decide : (0 : Nat).log2 < 256)).2.1

private theorem axis {f : Calls} (h : Contract f) {a : Nat} (ha : a < p)
    {t : Array Buffer} {k n : Nat} (hn : 0 < n) (hn' : n < 4)
    (first : f.toField (words a 128) t[k]!) (sq : f.sqr t[k]! t[2*k]!)
    (cube : f.mulField t[k]! t[2*k]! t[3*k]!) : Represents t[n*k]! (power a n) := by
  have loaded := load ha
  have bound : assemble (words a 128) < p := by rwa [loaded]
  have one := h.toField (length_words a 128) bound first
  rw [loaded] at one
  have two := h.sqr one sq
  have three := h.mulField one two cube
  rw [← small_eq ha hn']
  have cases' : n = 1 ∨ n = 2 ∨ n = 3 := by omega
  rcases cases' with rfl | rfl | rfl
  · simpa only [Nat.one_mul, small] using one
  · exact two
  · exact three

/-- Every accessed slot is initialized and in bounds. Its limbs encode exactly
    the ordinary table value proven in `JointWords.table_eq`. -/
theorem table_slot {f : Calls} (h : Contract f) {a b : Nat} (ha : a < p) (hb : b < p)
    {t : Array Buffer} (w : TableWrites f a b t) {i j : Nat} (hi : i < 4) (hj : j < 4)
    (used : ¬(i = 0 ∧ j = 0)) :
    0 < 4*i+j ∧ 4*i+j < t.size ∧ Represents t[4*i+j]! (table a b)[4*i+j]! := by
  refine ⟨by omega, by rw [w.size]; omega, ?_⟩
  rw [table_eq ha hb hi hj used]
  have left (n : Nat) (pos : 0 < n) (lim : n < 4) : Represents t[4*n]! (power a n) := by
    rw [Nat.mul_comm 4 n]
    exact axis h ha pos lim w.left (w.squares 4 (.inr rfl)) (w.cubes 4 (.inr rfl))
  have right (n : Nat) (pos : 0 < n) (lim : n < 4) : Represents t[n]! (power b n) := by
    simpa only [Nat.mul_one] using
      axis h hb pos lim w.right (w.squares 1 (.inl rfl)) (w.cubes 1 (.inl rfl))
  by_cases iz : i = 0
  · subst i
    simpa only [Nat.mul_zero, Nat.zero_add, power_zero, one_mul (power_lt ..)] using
      (show Represents t[j]! (power b j) from right j (by omega) hj)
  by_cases jz : j = 0
  · subst j
    simpa only [Nat.add_zero, power_zero, mul_one (power_lt ..)] using left i (by omega) hi
  exact h.mulField (left i (by omega) hi) (right j (by omega) hj)
    (w.interior i j (by omega) hi (by omega) hj)

/-- A successful scan records two squares and either a skipped multiply
    or a multiply by table[4*i+j]. Window k uses bit offset 2*k. -/
inductive Windows (f : Calls) (t : Array Buffer) (x y : List UInt32) :
    List Nat → Buffer → Buffer → Prop where
  | done (acc) : Windows f t x y [] acc acc
  | next {k ks acc tmp squared out last}
      (first : f.sqr acc tmp) (second : f.sqr tmp squared)
      (product : if digit x k = 0 ∧ digit y k = 0 then out = squared
        else f.mulField squared t[4*digit x k + digit y k]! out)
      (rest : Windows f t x y ks out last) : Windows f t x y (k :: ks) acc last

private theorem windows_refine {f : Calls} (h : Contract f) {a b u v : Nat} (ha : a < p)
    (hb : b < p) {t : Array Buffer} (w : TableWrites f a b t) {ks : List Nat} {acc last : Buffer}
    (run : Windows f t (words u 8) (words v 8) ks acc last)
    (bounded : ∀ k ∈ ks, k < 128) {z : Nat} (init : Represents acc z) :
    Represents last (ks.foldl (step (table a b) (words u 8) (words v 8)) z) := by
  induction run generalizing z with
  | done => exact init
  | @next k ks acc tmp squared out last first second product rest ih =>
    apply ih (fun n hn => bounded n (.tail _ hn))
    have hk := bounded k (.head _)
    have hi : digit (words u 8) k < 4 := by rw [digit_eq _ _ hk]; omega
    have hj : digit (words v 8) k < 4 := by rw [digit_eq _ _ hk]; omega
    have squares := h.sqr (h.sqr init first) second
    simp only [step]
    split <;> rename_i branch
    · rw [ite_eq_left branch] at product
      exact product ▸ squares
    · rw [ite_eq_right branch] at product
      exact h.mulField squares (table_slot h ha hb w hi hj branch).2.2 product

/-- On the guarded public Wasm path, the final 128 output words reassemble
    to the Lean operation at the actual publicProduct link boundary.
    The statement includes zero and all exponents with log2 below 256. -/
theorem public_product {f : Calls} (h : Contract f) {a b u v : Nat}
    (ha : a < p) (hb : b < p) (hu : u.log2 < 256) (hv : v.log2 < 256)
    {t : Array Buffer} (w : TableWrites f a b t) {initial last result : Buffer}
    (start : f.one initial)
    (run : Windows f t (words u 8) (words v 8) (List.range 128).reverse initial last)
    (finish : f.fromField last result) :
    result.length = 128 ∧ assemble result = PublicProof.publicProduct a b u v := by
  have hks (k : Nat) (mem : k ∈ (List.range 128).reverse) : k < 128 :=
    List.mem_range.mp (List.mem_reverse.mp mem)
  have rep := windows_refine h ha hb w run hks (h.one start)
  change Represents last (scan a b (words u 8) (words v 8)) at rep
  have fits {n : Nat} (hn : n.log2 < 256) : n < 2^256 :=
    (roundtrip_iff n 8).mp (guarded_inputs context_guards.1 ha hn).2.2
  rw [scan_eq ha hb (fits hu) (fits hv)] at rep
  exact h.fromField rep finish

end GenericField32
end SafeVote.Profile.JointWords
