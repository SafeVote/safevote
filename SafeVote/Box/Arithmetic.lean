import SafeVote.Box.Aggregate

/-! # The arithmetic behind the tally

`Board.aggregate` multiplies ciphertexts and `columnsOK` raises two shares to
the weights from `weight`. This file states what that arithmetic computes.
Every assumption about the group is a hypothesis of the theorem that uses it:
that `p` exceeds one, that `q`-th powers are one, that `Nat.powMod x (q - 2) q`
inverts `x` modulo `q`, and that exponents of `g` below `q` are determined by
the power. None of them is proven here. Nothing in this file says that a share
is honest, that a proof is sound or that a ciphertext hides its content. -/

namespace SafeVote.Box
open SafeVote.Profile

/-! ## Exponents -/

theorem power_add (a x y : Nat) : mul (power a x) (power a y) = power a (x + y) := by
  simp only [mul, power, Nat.powMod_def, Nat.pow_add, Nat.mod_mul_mod, Nat.mul_mod_mod]

theorem power_power (a x y : Nat) : power (power a x) y = power a (x * y) := by
  simp only [power, Nat.powMod_def, Nat.pow_mul]
  exact (Nat.pow_mod _ _ _).symm

private theorem one_mod_p {a : Nat} (ha : power a q = 1) : 1 % p = 1 := by
  simp only [power, Nat.powMod_def] at ha
  by_cases hp : p = 1
  · rw [hp, Nat.mod_one] at ha
    cases ha
  · by_cases hp0 : p = 0
    · rw [hp0]
    · exact Nat.mod_eq_of_lt (by omega)

/-- An element whose `q`-th power is one only sees exponents modulo `q`. -/
theorem power_order {a : Nat} (ha : power a q = 1) (k : Nat) : power a k = power a (k % q) := by
  have hk : k = q * (k / q) + k % q := (Nat.div_add_mod k q).symm
  have h1 : power a (q * (k / q)) = 1 % p := by
    rw [← power_power, ha]
    simp only [power, Nat.powMod_def, Nat.one_pow]
  have h2 : power a k = mul (power a (q * (k / q))) (power a (k % q)) := by
    rw [power_add, ← hk]
  rw [h2, h1]
  simp only [mul, power, Nat.powMod_def, Nat.mod_mul_mod, Nat.one_mul, Nat.mod_mod]

private theorem power_cancel {a : Nat} (ha : power a q = 1) (hq : 0 < q) {x n m : Nat}
    (h : power a (x + n) = power a (x + m)) : power a n = power a m := by
  have hx : x < q * (x / q + 1) := Nat.lt_mul_div_succ x hq
  have hshift : ∀ k, mul (power a (q * (x / q + 1) - x)) (power a (x + k)) = power a k := by
    intro k
    rw [power_add, show q * (x / q + 1) - x + (x + k) = q * (x / q + 1) + k by omega,
      power_order ha, Nat.mul_add_mod, ← power_order ha]
  rw [← hshift n, ← hshift m, h]

/-! ## Encryptions multiply -/

/-- A lifted ElGamal encryption of the number `m` under `key` with nonce `r`. -/
def lifted (key r m : Nat) : Cipher := ⟨power g r, mul (power key r) (power g m)⟩

/-- The executable `encryption` is the lifted encryption of one or of zero. -/
theorem encryption_lifted (key nonce : Nat) (yes : Bool) :
    encryption key nonce yes = lifted key nonce (if yes then 1 else 0) := by
  cases yes
  · simp only [encryption, lifted, Bool.false_eq_true, ↓reduceIte, mul, power, Nat.powMod_def,
      Nat.pow_zero, Nat.mul_mod_mod]
  · simp only [encryption, lifted, ↓reduceIte, mul, power, Nat.powMod_def, Nat.pow_one,
      Nat.mul_mod_mod]

private theorem mul_mul_mul_comm (a b c d : Nat) :
    mul (mul a b) (mul c d) = mul (mul a c) (mul b d) := by
  simp only [mul, Nat.mod_mul_mod, Nat.mul_mod_mod]
  rw [Nat.mul_mul_mul_comm]

/-- The product law. `Cipher.times` on two lifted encryptions under one key adds
    the nonces and adds the encrypted numbers. This holds for any modulus and
    any `g`. -/
theorem lifted_times (key r₁ m₁ r₂ m₂ : Nat) :
    (lifted key r₁ m₁).times (lifted key r₂ m₂) = lifted key (r₁ + r₂) (m₁ + m₂) := by
  simp only [Cipher.times, lifted]
  rw [mul_mul_mul_comm, power_add, power_add, power_add]

private theorem lifted_zero (hp : 1 < p) (key : Nat) : lifted key 0 0 = ⟨1, 1⟩ := by
  simp only [lifted, mul, power, Nat.powMod_def, Nat.pow_zero, Nat.mod_eq_of_lt hp, Nat.mul_one]

private theorem fold_lifted (key : Nat) (parts : List (Nat × Nat)) (r m : Nat) :
    (parts.map fun x => lifted key x.1 x.2).foldl Cipher.times (lifted key r m) =
      lifted key (r + (parts.map (·.1)).sum) (m + (parts.map (·.2)).sum) := by
  induction parts generalizing r m with
  | nil => rfl
  | cons x xs ih =>
    simp only [List.map_cons, List.foldl_cons, List.sum_cons]
    rw [lifted_times, ih, Nat.add_assoc, Nat.add_assoc]

/-- The executable `product` of lifted encryptions under one key is the lifted
    encryption of the sum, with the sum of the nonces. -/
theorem product_lifted (hp : 1 < p) (key : Nat) (parts : List (Nat × Nat)) :
    product (parts.map fun x => lifted key x.1 x.2) =
      lifted key (parts.map (·.1)).sum (parts.map (·.2)).sum := by
  rw [product, ← lifted_zero hp key, fold_lifted, Nat.zero_add, Nat.zero_add]

/-- If column `j` of every voter's last admitted envelope is a lifted encryption
    under one key, column `j` of the aggregate is the lifted encryption of the
    sum of the encrypted numbers. The hypothesis about the envelopes is not
    something the verifier can check. The ballot proofs are meant to enforce it. -/
theorem aggregate_lifted {pin : Bytes} {wanted : Option Lean.Json} {header : Lean.Json}
    {rows : List Lean.Json} {b : Board} {keys : List Bytes} {casts : List Admission}
    (h : Reached pin wanted header rows b keys casts) (hp : 1 < p) {j : Nat}
    (hj : j < b.e.widths.sum) {key : Nat} {parts : List (Nat × Nat)}
    (hparts : (lastBallots keys casts).filterMap (·.votes[j]?) =
      parts.map fun x => lifted key x.1 x.2) :
    b.aggregate[j]? = some (lifted key (parts.map (·.1)).sum (parts.map (·.2)).sum) := by
  rw [aggregate_column h hj, hparts, product_lifted hp]

/-! ## Two shares recombine -/

private theorem lagrange_identity (w w' i j e e' s a d d' q cW cW' cA cB kD : Int) :
    w * (s + a * i) + w' * (s + a * j) - s -
      q * (-(cW * (s + a * i)) - cW' * (s + a * j) +
        i * (e * e' - cA * e' - cB * e) * (s + a * j) + s * cA - s * e * kD) =
    (s + a * i) * (q * cW + w - j * e) + (s + a * j) * (q * cW' + w' - i * e') +
      (i * (s + a * j) * e' - s) * (q * cA + 1 - d * e) +
      i * (s + a * j) * e * (q * cB + 1 - d' * e') -
      e * s * (d - (j - i) - q * kD) + i * (s + a * j) * e * e' * (d + d' - q) := by
  grind

private theorem lagrange_int (w w' i j e e' s a d d' q cW cW' cA cB kD : Int)
    (h1 : q * cW + w = j * e) (h2 : q * cW' + w' = i * e')
    (h3 : q * cA + 1 = d * e) (h4 : q * cB + 1 = d' * e')
    (h5 : d = j - i + q * kD) (h6 : d + d' = q) :
    w * (s + a * i) + w' * (s + a * j) - s =
      q * (-(cW * (s + a * i)) - cW' * (s + a * j) +
        i * (e * e' - cA * e' - cB * e) * (s + a * j) + s * cA - s * e * kD) := by
  have key := lagrange_identity w w' i j e e' s a d d' q cW cW' cA cB kD
  have p1 : q * cW + w - j * e = 0 := by omega
  have p2 : q * cW' + w' - i * e' = 0 := by omega
  have p3 : q * cA + 1 - d * e = 0 := by omega
  have p4 : q * cB + 1 - d' * e' = 0 := by omega
  have p5 : d - (j - i) - q * kD = 0 := by omega
  have p6 : d + d' - q = 0 := by omega
  rw [p1, p2, p3, p4, p5, p6] at key
  simp only [Int.mul_zero, Int.add_zero, Int.sub_zero] at key
  omega

private theorem mod_eq_of_int {x s n : Nat} (k : Int) (h : (x : Int) - s = n * k) :
    x % n = s % n := by
  have h1 : (x : Int) % n = (s : Int) % n := by
    rw [Int.emod_eq_emod_iff_emod_sub_eq_zero, h, Int.mul_emod_right]
  exact_mod_cast h1

private theorem difference {i j n : Nat} (hi : i < n) (hj : j < n) (hij : i ≠ j) :
    0 < (j + n - i) % n ∧ (j + n - i) % n < n ∧ (j + n - i) % n + (i + n - j) % n = n ∧
      ∃ k : Int, ((j + n - i) % n : Nat) = (j : Int) - i + n * k := by
  rcases Nat.lt_or_gt_of_ne hij with h | h
  · have h1 : j + n - i = (j - i) + n := by omega
    have h2 : (j + n - i) % n = j - i := by
      rw [h1, Nat.add_mod_right, Nat.mod_eq_of_lt (by omega)]
    have h3 : (i + n - j) % n = i + n - j := Nat.mod_eq_of_lt (by omega)
    refine ⟨by omega, by omega, by omega, 0, ?_⟩
    rw [h2]
    omega
  · have h1 : i + n - j = (i - j) + n := by omega
    have h2 : (i + n - j) % n = i - j := by
      rw [h1, Nat.add_mod_right, Nat.mod_eq_of_lt (by omega)]
    have h3 : (j + n - i) % n = j + n - i := Nat.mod_eq_of_lt (by omega)
    refine ⟨by omega, by omega, by omega, 1, ?_⟩
    rw [h3]
    omega

/-- The Lagrange identity for `weight`. Take a line with value `s` at zero and
    slope `c`. Its values at two different points `i` and `j`, weighted by
    `weight i j` and `weight j i`, sum to `s` modulo `q`. The hypothesis `hinv`
    says that `Nat.powMod x (q - 2) q` inverts `x` modulo `q`, which Fermat's
    little theorem gives for a prime `q`. Neither that theorem nor the primality
    of `q` is proven here. -/
theorem weight_recombines {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j)
    (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1) (s c : Nat) :
    (weight i j * (s + c * i) + weight j i * (s + c * j)) % q = s % q := by
  obtain ⟨hd0, hdq, hsum, kD, hkD⟩ := difference hi hj hij
  obtain ⟨hd0', hdq', -, -⟩ := difference hj hi (Ne.symm hij)
  have hA := hinv _ hd0 hdq
  have hB := hinv _ hd0' hdq'
  unfold weight
  generalize (j + q - i) % q = d at *
  generalize (i + q - j) % q = d' at *
  generalize Nat.powMod d (q - 2) q = e at *
  generalize Nat.powMod d' (q - 2) q = e' at *
  have h1 := Nat.div_add_mod (j * e) q
  have h2 := Nat.div_add_mod (i * e') q
  have h3 := Nat.div_add_mod (d * e) q
  have h4 := Nat.div_add_mod (d' * e') q
  rw [hA] at h3
  rw [hB] at h4
  generalize j * e % q = w at *
  generalize i * e' % q = w' at *
  generalize j * e / q = cW at *
  generalize i * e' / q = cW' at *
  generalize d * e / q = cA at *
  generalize d' * e' / q = cB at *
  have h1' : (q : Int) * cW + w = j * e := by exact_mod_cast h1
  have h2' : (q : Int) * cW' + w' = i * e' := by exact_mod_cast h2
  have h3' : (q : Int) * cA + 1 = d * e := by exact_mod_cast h3
  have h4' : (q : Int) * cB + 1 = d' * e' := by exact_mod_cast h4
  have h6' : (d : Int) + d' = q := by exact_mod_cast hsum
  have key := lagrange_int w w' i j e e' s c d d' q cW cW' cA cB kD h1' h2' h3' h4' hkD h6'
  exact mod_eq_of_int _ (by push_cast; exact key)

/-- Two shares of a line recombine in the exponent. If `a` has order dividing
    `q`, raising `a ^ (s + c * i)` and `a ^ (s + c * j)` to the two weights and
    multiplying gives `a ^ s`. -/
theorem shares_recombine {a i j : Nat} (ha : power a q = 1) (hi : i < q) (hj : j < q)
    (hij : i ≠ j) (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1)
    (s c : Nat) :
    mul (power (power a (s + c * i)) (weight i j)) (power (power a (s + c * j)) (weight j i)) =
      power a s := by
  have hexp : ((s + c * i) * weight i j + (s + c * j) * weight j i) % q = s % q := by
    rw [Nat.mul_comm (s + c * i), Nat.mul_comm (s + c * j)]
    exact weight_recombines hi hj hij hinv s c
  rw [power_power, power_power, power_add,
    power_order ha ((s + c * i) * weight i j + (s + c * j) * weight j i), hexp]
  exact (power_order ha s).symm

/-- What the column check of `columnsOK` computes for a lifted encryption under
    the key `g ^ s` when both shares are the honest ones for a line through `s`. -/
theorem column_value {i j : Nat} (hg : power g q = 1) (hi : i < q) (hj : j < q) (hij : i ≠ j)
    (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1) (s c r n : Nat) :
    mul (mul (power (power (power g r) (s + c * i)) (weight i j))
      (power (power (power g r) (s + c * j)) (weight j i))) (power g n) =
      power g (r * s + n) := by
  have hone : power (power g r) q = 1 := by
    rw [power_power, power_order hg, Nat.mul_mod_left]
    simp only [power, Nat.powMod_def, Nat.pow_zero]
    exact one_mod_p hg
  rw [shares_recombine hone hi hj hij hinv, power_power, power_add]

/-- With honest shares the column check accepts exactly the encrypted number.
    `hlog` says that exponents of `g` below `q` are determined by the power, and
    `hg` that `g` has order dividing `q`. Both are hypotheses. So is the honesty
    of the shares, which the share proofs are meant to enforce. -/
theorem column_check_iff {i j : Nat} (hg : power g q = 1)
    (hlog : ∀ x y, x < q → y < q → power g x = power g y → x = y)
    (hi : i < q) (hj : j < q) (hij : i ≠ j)
    (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1)
    (s c r : Nat) {m n : Nat} (hm : m < q) (hn : n < q) :
    mul (mul (power (power (lifted (power g s) r m).a (s + c * i)) (weight i j))
      (power (power (lifted (power g s) r m).a (s + c * j)) (weight j i))) (power g n) =
      (lifted (power g s) r m).b ↔ n = m := by
  have hb : (lifted (power g s) r m).b = power g (r * s + m) := by
    simp only [lifted]
    rw [power_power, power_add, Nat.mul_comm s r]
  have ha : (lifted (power g s) r m).a = power g r := rfl
  rw [hb, ha, column_value hg hi hj hij hinv]
  constructor
  · intro h
    exact hlog n m hn hm (power_cancel hg (Nat.lt_of_le_of_lt (Nat.zero_le _) hn) h)
  · intro h
    rw [h]

/-! ## The reported total -/

/-- One column of an accepted `columnsOK` check: the total is at most the
    turnout and satisfies the column equation. -/
theorem columnsOK_column {turnout u v : Nat} {cts : List Cipher} {xs ys ns : List Nat}
    (h : columnsOK turnout u v cts xs ys ns = true) {k : Nat} {ct : Cipher} {x y n : Nat}
    (hct : cts[k]? = some ct) (hx : xs[k]? = some x) (hy : ys[k]? = some y)
    (hn : ns[k]? = some n) :
    n ≤ turnout ∧ mul (mul (power x u) (power y v)) (power g n) = ct.b := by
  induction cts generalizing xs ys ns k with
  | nil => simp at hct
  | cons c cs ih =>
    cases xs with
    | nil => simp [columnsOK] at h
    | cons x' xs =>
      cases ys with
      | nil => simp [columnsOK] at h
      | cons y' ys =>
        cases ns with
        | nil => simp [columnsOK] at h
        | cons n' ns =>
          simp only [columnsOK, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq] at h
          cases k with
          | zero =>
            simp only [List.getElem?_cons_zero, Option.some.injEq] at hct hx hy hn
            subst hct hx hy hn
            exact ⟨h.1.1, h.1.2⟩
          | succ k =>
            simp only [List.getElem?_cons_succ] at hct hx hy hn
            exact ih h.2 hct hx hy hn

/-- The reported total of a column is the sum of the encrypted votes when the
    ballots are well formed and both shares are honest. The hypotheses spell
    out what that means: column `k` of every voter's last admitted envelope is
    a lifted encryption under the key `g ^ s`, the two shares for that column
    are the aggregate's first component raised to two points of a line through
    `s`, and the group facts hold. The verifier checks none of these directly.
    The ballot and share proofs are meant to enforce the first two. -/
theorem honest_total {pin : Bytes} {wanted : Option Lean.Json} {header : Lean.Json}
    {rows : List Lean.Json} {b : Board} {keys : List Bytes} {casts : List Admission}
    (h : Reached pin wanted header rows b keys casts) {turnout i j : Nat}
    {xs ys totals : List Nat}
    (hcheck : columnsOK turnout (weight i j) (weight j i) b.aggregate xs ys totals = true)
    (hp : 1 < p) (hg : power g q = 1)
    (hlog : ∀ x y, x < q → y < q → power g x = power g y → x = y)
    (hinv : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1)
    (hi : i < q) (hj : j < q) (hij : i ≠ j) (hturnout : turnout < q)
    {k : Nat} (hk : k < b.e.widths.sum) {s c : Nat} {parts : List (Nat × Nat)}
    (hparts : (lastBallots keys casts).filterMap (·.votes[k]?) =
      parts.map fun x => lifted (power g s) x.1 x.2)
    (hsum : (parts.map (·.2)).sum < q) {x y n : Nat}
    (hx : xs[k]? = some x) (hy : ys[k]? = some y) (hn : totals[k]? = some n)
    (hxs : x = power (power g (parts.map (·.1)).sum) (s + c * i))
    (hys : y = power (power g (parts.map (·.1)).sum) (s + c * j)) :
    n = (parts.map (·.2)).sum := by
  have hagg := aggregate_lifted h hp hk hparts
  obtain ⟨hle, heq⟩ := columnsOK_column hcheck hagg hx hy hn
  rw [hxs, hys] at heq
  exact (column_check_iff hg hlog hi hj hij hinv s c _ hsum (Nat.lt_of_le_of_lt hle hturnout)).mp
    heq

end SafeVote.Box
