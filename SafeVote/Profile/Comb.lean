import SafeVote.Profile.PublicProof
import SafeVote.Profile.Group

/-! Four-way comb for public 256-bit responses. Never use a secret
    exponent as an index. The portable verifier shares the key table across a ballot. -/
namespace SafeVote.Profile.PublicProof.Comb
open SafeVote.Profile

private def pair (x y : Nat) := #[1, x, y, reducedMul x y]

private def table (xs : Quarters) :=
  let lo := pair xs.a xs.b
  let hi := pair xs.c xs.d
  (Array.range 16).map fun i => reducedMul lo[i%4]! hi[i/4]!

private theorem pair_eq (a i j b c : Nat) (hb : b < 2) (hc : c < 2) :
    (pair (power a i) (power a j))[b + 2*c]! = power a (i*b + j*c) := by
  have h : b = 0 ∨ b = 1 := by omega
  have k : c = 0 ∨ c = 1 := by omega
  rcases h with rfl|rfl <;> rcases k with rfl|rfl <;>
    simp [pair, reducedMul, power_add, power_zero]

private def digit (n : Nat) :=
  (n % 2 + 2 * (n / 2^64 % 2)) + 4 * (n / 2^128 % 2 + 2 * (n / 2^192 % 2))

/-- Extract the same public bits without full-width division or remainder. -/
private def bitDigit (n : Nat) :=
  ((n &&& 1) + 2 * ((n >>> 64) &&& 1)) +
  4 * (((n >>> 128) &&& 1) + 2 * ((n >>> 192) &&& 1))

@[csimp] private theorem digit_eq : digit = bitDigit := by
  funext n
  simp only [digit, bitDigit, Nat.and_one_is_mod, Nat.shiftRight_eq_div_pow]

private def slice (n w : Nat) :=
  (1 * (n % w) + 2^64 * (n / 2^64 % w)) +
  (2^128 * (n / 2^128 % w) + 2^192 * (n / 2^192 % w))

private theorem table_eq (a n : Nat) :
    (table (quarters a))[digit n]! = power a (slice n 2) := by
  have h : a % p = power a 1 := by rw [power, Nat.powMod_def, Nat.pow_one]
  rw [getElem!_pos _ _ (by simp only [table, Array.size_map, Array.size_range, digit]; omega)]
  simp only [table, Array.getElem_map, Array.getElem_range, quarters, h,
    show digit n % 4 = n % 2 + 2 * (n / 2^64 % 2) by unfold digit; omega,
    show digit n / 4 = n / 2^128 % 2 + 2 * (n / 2^192 % 2) by unfold digit; omega]
  rw [pair_eq _ _ _ _ _ (by omega) (by omega), pair_eq _ _ _ _ _ (by omega) (by omega),
    reducedMul, power_add]
  rfl

private def scan (l r : Array Nat) (u v : Nat) : Nat → Nat
  | 0 => 1
  | k+1 =>
    let x := scan l r (u >>> 1) (v >>> 1) k
    reducedMul (reducedMul (reducedMul x x) l[digit u]!) r[digit v]!

private theorem step (n w : Nat) :
    slice (n / 2) w + slice (n / 2) w + slice n 2 = slice n (w * 2) := by
  have low (x : Nat) : x / 2 % w + x / 2 % w + x % 2 = x % (w * 2) := by
    rw [Nat.mul_comm w, Nat.mod_mul (a := 2) (b := w)]
    omega
  have part (d : Nat) : n / 2 / d % w + n / 2 / d % w + n / d % 2 = n / d % (w * 2) := by
    rw [Nat.div_div_eq_div_mul, Nat.mul_comm, ← Nat.div_div_eq_div_mul]
    exact low _
  unfold slice
  rw [← low n, ← part (2^64), ← part (2^128), ← part (2^192)]
  omega

private theorem scan_eq (a b u v k : Nat) :
    scan (table (quarters a)) (table (quarters b)) u v k =
      mul (power a (slice u (2^k))) (power b (slice v (2^k))) := by
  induction k generalizing u v with
  | zero => simp [scan, slice, Nat.mod_one, power_zero, one_mul one_lt_p]
  | succ k ih =>
    rw [scan, Nat.shiftRight_eq_div_pow, Nat.shiftRight_eq_div_pow, Nat.pow_one,
      ih, table_eq, table_eq, reducedMul, mul_mul_mul_comm,
      power_add, power_add, mul_assoc, mul_mul_mul_comm, power_add,
      power_add, step, step, Nat.pow_succ]

private theorem full (n : Nat) (hn : n < 2^256) : slice n (2^64) = n := by
  unfold slice
  omega

/-- Build the table once. Only the public exponent pair varies across scans. -/
structure Prepared (a : Nat) where
  entries : Array Nat
  same : entries = table (quarters a)

def prepare (a : Nat) (qs : Quarters) (h : qs = quarters a) : Prepared a :=
  ⟨table qs, by rw [h]⟩

def evaluate {a b : Nat} (left : Prepared a) (right : Prepared b) (s : Response) :=
  if s.v < 2^256 && s.c < 2^256 then scan left.entries right.entries s.v s.c 64
  else product a b s

theorem evaluate_eq {a b : Nat} (left : Prepared a) (right : Prepared b) (s : Response) :
    evaluate left right s = product a b s := by
  unfold evaluate
  split
  · rename_i h
    simp only [Bool.and_eq_true, decide_eq_true_eq] at h
    rw [left.same, right.same, scan_eq, full _ h.1, full _ h.2]
    rfl
  · rfl

def shifted (x y : Quarters) : Quarters :=
  ⟨reducedMul x.a y.a, reducedMul x.b y.b, reducedMul x.c y.c, reducedMul x.d y.d⟩

theorem shifted_eq (x y : Nat) :
    shifted (quarters x) (quarters y) = quarters (mul x y) := by
  simp only [shifted, quarters, reducedMul, mul_power]
  simp [mul, Nat.mod_mul_mod, Nat.mul_mod_mod]

private theorem pair_mul (a b c d i : Nat) (hi : i < 4) :
    reducedMul (pair a b)[i]! (pair c d)[i]! =
      (pair (reducedMul a c) (reducedMul b d))[i]! := by
  have h : i = 0 ∨ i = 1 ∨ i = 2 ∨ i = 3 := by omega
  rcases h with rfl|rfl|rfl|rfl
  · exact one_mul one_lt_p
  · rfl
  · rfl
  · exact mul_mul_mul_comm a b c d

private theorem table_mul (x y : Quarters) :
    Array.zipWith reducedMul (table x) (table y) = table (shifted x y) := by
  apply Array.ext
  · simp [table]
  intro i hi hj
  have small : i < 16 := by simpa [table] using hj
  simp only [Array.getElem_zipWith, table, Array.getElem_map, Array.getElem_range, shifted]
  have interchange (a b c d : Nat) :
      reducedMul (reducedMul a b) (reducedMul c d) =
        reducedMul (reducedMul a c) (reducedMul b d) := mul_mul_mul_comm a b c d
  rw [interchange, pair_mul _ _ _ _ _ (by omega), pair_mul _ _ _ _ _ (by omega)]

/-- Multiply public bases by combining corresponding entries. The four
    quarter shifts are multiplicative, as is each product selected by a digit. -/
def Prepared.combine {x y : Nat} (l : Prepared x) (r : Prepared y) : Prepared (reducedMul x y) :=
  ⟨Array.zipWith reducedMul l.entries r.entries,
    by rw [l.same, r.same, table_mul, shifted_eq]; rfl⟩

-- Keep the compiler's once cells lazy. A worker that only seals a ballot
-- or refuses its input before the first selection needs neither table.
def generator (_ : Unit) := prepare g (shifts g) (shifts_eq g)
private def inverse (_ : Unit) := shifts (power g (q-1))

def inverseTable (_ : Unit) : Prepared (power g (q-1)) :=
  prepare _ (inverse ()) (shifts_eq _)

@[noinline] def keyTable (key : Nat) : Prepared key :=
  prepare key (shifts key) (shifts_eq key)

end SafeVote.Profile.PublicProof.Comb
