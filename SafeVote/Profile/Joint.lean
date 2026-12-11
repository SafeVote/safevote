import SafeVote.Profile.Crypto

/-! # Joint exponentiation for public proof responses

Only the verifier uses this routine. It branches on both exponents. Never
pass a nonce, a secret share, or the prover's simulated response here.
The prover continues to call `Profile.commitments` directly. -/

namespace SafeVote.Profile.PublicProof
open SafeVote.Profile

/- Estimate the quotient using leading digits and a precomputed reciprocal.
   The estimate only affects speed. Check both bounds and fall back to %
   outside them, including for inputs wider than a product of residues. -/
private def correct (x modulus estimate : Nat) : Nat :=
  let multiple := estimate * modulus
  if multiple ≤ x then
    let r := x - multiple
    if r < modulus then r
    else if r - modulus < modulus then r - modulus
    else r % modulus
  else x % modulus

private theorem correct_eq (x m k : Nat) : correct x m k = x % m := by
  unfold correct
  dsimp only
  split
  · rename_i h
    have eq : x % m = (x - k*m) % m := by
      simpa only [Nat.sub_add_cancel h] using Nat.add_mul_mod_self_right (x - k*m) k m
    rw [eq]
    split
    · exact (Nat.mod_eq_of_lt ‹_›).symm
    · rename_i h₁
      split
      · rename_i h₂
        rw [Nat.mod_eq_sub_mod (Nat.le_of_not_gt h₁), Nat.mod_eq_of_lt h₂]
      · rfl
  · rfl

private def reciprocal : Nat := (1 <<< 8192) / p

private def fastMul (a b : Nat) : Nat :=
  let x := a * b
  correct x p (((x >>> 4064) * reciprocal) >>> 4128)

/-- An exact reduction for public arithmetic and the separate fixed-base
    experiment. The quotient correction and fallback have variable timing. -/
def reducedMul := mul

@[csimp] private theorem reducedMul_eq : reducedMul = fastMul := by
  funext a b
  exact (correct_eq _ _ _).symm

/- Append n bits to an exponent by squaring n times and multiplying by
   the already computed power for the low bits. -/
private def squares (x : Nat) : Nat → Nat
  | 0 => x
  | n + 1 =>
    let y := squares x n
    reducedMul y y

private def appendBits (hi : Nat) (n : Nat) (lo : Nat) : Nat :=
  reducedMul (squares hi n) lo

private theorem squares_eq (a u n : Nat) :
    squares (a^u % p) n = a^(u * 2^n) % p := by
  induction n with
  | zero => simp [squares]
  | succ n ih =>
    rw [squares, ih, Nat.pow_succ 2 n, ← Nat.mul_assoc, Nat.pow_mul a (u * 2^n) 2, Nat.pow_two]
    simp only [reducedMul, mul, Nat.mod_mul_mod, Nat.mul_mod_mod]

private theorem append_eq {x y a u v : Nat} (n : Nat)
    (hx : x = a^u % p) (hy : y = a^v % p) :
    appendBits x n y = a^(u * 2^n + v) % p := by
  rw [appendBits, hx, hy, squares_eq, Nat.pow_add]
  simp only [reducedMul, mul, Nat.mod_mul_mod, Nat.mul_mod_mod]

/-- Fixed exponent for public subgroup checks only. Each rN has exponent
    2^N - 1. The last byte of q is 0x43, appended as 01 then 000011.
    Total cost is 255 squarings and 12 products. -/
def subgroupPower (a : Nat) : Nat :=
  let r1 := a % p
  let r2 := appendBits r1 1 r1
  let r3 := appendBits r2 1 r1
  let r6 := appendBits r3 3 r3
  let r12 := appendBits r6 6 r6
  let r15 := appendBits r12 3 r3
  let r30 := appendBits r15 15 r15
  let r31 := appendBits r30 1 r1
  let r62 := appendBits r31 31 r31
  let r124 := appendBits r62 62 r62
  let r248 := appendBits r124 124 r124
  appendBits (appendBits r248 2 r1) 6 r2

private theorem finishChain {a r e : Nat} (h : r = a^e % p) (he : e = 2^256 - 189) :
    r = power a q := by
  rw [power, Nat.powMod_def, q_value, ← he]
  exact h

theorem subgroupPower_eq (a : Nat) : subgroupPower a = power a q := by
  have h1 : a % p = a^1 % p := by rw [Nat.pow_one]
  have h2 := append_eq 1 h1 h1
  have h3 := append_eq 1 h2 h1
  have h6 := append_eq 3 h3 h3
  have h12 := append_eq 6 h6 h6
  have h15 := append_eq 3 h12 h3
  have h30 := append_eq 15 h15 h15
  have h31 := append_eq 1 h30 h1
  have h62 := append_eq 31 h31 h31
  have h124 := append_eq 62 h62 h62
  have h248 := append_eq 124 h124 h124
  have result := append_eq 6 (append_eq 2 h248 h1) h2
  exact finishChain result rfl

/-- The four bases for the successive 64-bit quarters of a public exponent. -/
structure Quarters where
  a : Nat
  b : Nat
  c : Nat
  d : Nat

def quarters (a : Nat) : Quarters :=
  ⟨a % p, power a (2^64), power a (2^128), power a (2^192)⟩

/-- A fixed public base needs the three shifts without a membership check. -/
def shifts (a : Nat) : Quarters :=
  let r := a % p
  let b := squares r 64
  let c := squares b 64
  ⟨r, b, c, squares c 64⟩

theorem shifts_eq (a : Nat) : shifts a = quarters a := by
  have h : a % p = a^1 % p := by rw [Nat.pow_one]
  have step (u : Nat) : squares (power a u) 64 = power a (u * 2^64) := by
    rw [power, Nat.powMod_def, squares_eq, power, Nat.powMod_def]
  have base : a % p = power a 1 := by rw [power, Nat.powMod_def, ← h]
  simp only [shifts, quarters, base, step]

/-- Reuse the subgroup check to obtain the quarter bases. Each rN is the
    base raised to 2^N - 1, so one more factor gives the shift by N bits.
    In total this takes 255 squarings and 16 other products. -/
def splitPower (a : Nat) : Nat × Quarters :=
  let r1 := a % p
  let r2 := appendBits r1 1 r1
  let r4 := appendBits r2 2 r2
  let r8 := appendBits r4 4 r4
  let r16 := appendBits r8 8 r8
  let r32 := appendBits r16 16 r16
  let r64 := appendBits r32 32 r32
  let r128 := appendBits r64 64 r64
  let r192 := appendBits r128 64 r64
  let r224 := appendBits r192 32 r32
  let r240 := appendBits r224 16 r16
  let r248 := appendBits r240 8 r8
  (appendBits (appendBits r248 2 r1) 6 r2,
    ⟨r1, reducedMul r64 r1, reducedMul r128 r1, reducedMul r192 r1⟩)

private theorem shift_eq {a r e : Nat} (h : r = a^e % p) (n : Nat) (he : e + 1 = 2^n) :
    reducedMul r (a % p) = power a (2^n) := by
  rw [reducedMul, mul, h, Nat.mod_mul_mod, Nat.mul_mod_mod, power, Nat.powMod_def,
    ← he, Nat.pow_succ]

/-- Both outputs agree with the independent powers for every base, including
    bases that fail the subgroup check. -/
theorem splitPower_eq (a : Nat) : splitPower a = (power a q, quarters a) := by
  have h1 : a % p = a^1 % p := by rw [Nat.pow_one]
  have h2 := append_eq 1 h1 h1
  have h4 := append_eq 2 h2 h2
  have h8 := append_eq 4 h4 h4
  have h16 := append_eq 8 h8 h8
  have h32 := append_eq 16 h16 h16
  have h64 := append_eq 32 h32 h32
  have h128 := append_eq 64 h64 h64
  have h192 := append_eq 64 h128 h64
  have h224 := append_eq 32 h192 h32
  have h240 := append_eq 16 h224 h16
  have h248 := append_eq 8 h240 h8
  have result := append_eq 6 (append_eq 2 h248 h1) h2
  simp only [splitPower, quarters, finishChain result rfl,
    shift_eq h64 64 rfl, shift_eq h128 128 rfl, shift_eq h192 192 rfl]

private def powers (a : Nat) : Array Nat :=
  let x := reducedMul a a
  #[1, a, x, reducedMul x a]

/-- Entry 4*i + j holds a^i * b^j modulo p, for digits from zero to three. -/
private def table (a b : Nat) : Array Nat :=
  let xs := powers a
  let ys := powers b
  (Array.range 16).map fun i => reducedMul xs[i / 4]! ys[i % 4]!

private def fourth (x : Nat) : Nat :=
  let sq := reducedMul x x
  reducedMul sq sq

/-- Scan base-four digits from the most significant pair. Two shared
    squarings and at most one table product per pair. The protocol checks
    both scalars below q before entry, so the recursion has at most 128 steps. -/
private def scan (t : Array Nat) (u v : Nat) : Nat :=
  if u = 0 ∧ v = 0 then 1 % p
  else
    let r := fourth (scan t (u / 4) (v / 4))
    let i := u % 4 * 4 + v % 4
    if i = 0 then r else reducedMul r t[i]!
termination_by u + v
decreasing_by omega

private theorem powers_eq (a i : Nat) (hi : i < 4) :
    (powers a)[i]! % p = a^i % p := by
  have : i = 0 ∨ i = 1 ∨ i = 2 ∨ i = 3 := by omega
  rcases this with rfl|rfl|rfl|rfl
  · rfl
  · simp [powers, reducedMul]
  · simp [powers, reducedMul, mul, Nat.pow_two]
  · simp [powers, reducedMul, mul, Nat.pow_succ a 2, Nat.pow_two, Nat.mod_mul_mod]

private theorem table_eq (a b u v : Nat) (hu : u < 4) (hv : v < 4) :
    (table a b)[u*4+v]! = a^u * b^v % p := by
  rw [getElem!_pos _ _ (by simp [table]; omega)]
  simp only [table, Array.getElem_map, Array.getElem_range, show (u*4+v)/4 = u by omega,
    show (u*4+v)%4 = v by omega, reducedMul, mul]
  rw [Nat.mul_mod, powers_eq a u hu, powers_eq b v hv, Nat.mod_mul_mod, Nat.mul_mod_mod]

private theorem fourth_eq (x : Nat) : fourth (x % p) = x^4 % p := by
  rw [show 4 = 2 * 2 from rfl, Nat.pow_mul]
  simp only [fourth, reducedMul, mul, Nat.mod_mul_mod, Nat.mul_mod_mod, Nat.pow_two]

private theorem scan_eq (a b u v : Nat) :
    scan (table a b) u v = a^u * b^v % p := by
  rw [scan]
  split
  · rename_i hz
    obtain ⟨rfl, rfl⟩ := hz
    simp
  · have ih := scan_eq a b (u/4) (v/4)
    simp only [ih, fourth_eq, Nat.mul_pow, ← Nat.pow_mul,
      table_eq a b (u % 4) (v % 4) (by omega) (by omega)]
    conv =>
      rhs
      rw [show u = u/4*4+u%4 by omega, show v = v/4*4+v%4 by omega, Nat.pow_add, Nat.pow_add b]
    split
    · rw [show u%4 = 0 by omega, show v%4 = 0 by omega, Nat.pow_zero, Nat.pow_zero,
        Nat.mul_one, Nat.mul_one]
    · rw [reducedMul, mul, Nat.mod_mul_mod, Nat.mul_mod_mod, Nat.mul_mul_mul_comm]
termination_by u + v
decreasing_by omega

/-- One joint power product. The exponent inputs are a public response. -/
def joint (a b : Nat) (s : Response) := scan (table a b) s.v s.c

/-- The original expression remains the definition seen by protocol proofs. -/
def product (a b : Nat) (s : Response) := mul (power a s.v) (power b s.c)

/-- Separate link boundary for the browser verifier. All four arguments
    are public. The native and portable targets use their usual paths. -/
@[noinline] def publicProduct (a b v c : @& Nat) : Nat :=
  mul (power a v) (power b c)

theorem product_eq_joint : product = joint := by
  funext a b s
  rw [joint, scan_eq]
  simp only [product, mul, power, Nat.powMod_def, Nat.mod_mul_mod, Nat.mul_mod_mod]

/-- The four arguments at the link boundary give the same mathematical
    result as the base-four scan, including zero exponents. -/
theorem publicProduct_eq_joint (a b v c : Nat) :
    publicProduct a b v c = joint a b ⟨c, v⟩ := by
  rw [← product_eq_joint]
  rfl

end SafeVote.Profile.PublicProof
