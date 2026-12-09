import SafeVote.Box.Aggregate
import SafeVote.Profile.Int4096

/-! # The arithmetic behind the tally

`Board.aggregate` multiplies ciphertexts and `columnsOK` raises two shares to
the weights from `weight`. This file states what that arithmetic computes.

The group is the suite `int4096`. What holds for every suite is proven once
under `Profile/Suite` and used here through `int4096_laws`. No theorem here
takes a hypothesis about the fixed parameters `p`, `q` and `g`. The facts
that are used are proven in `Profile/Parameters.lean`: `p` exceeds one, the
`q`-th power of `g` is one, `Nat.powMod x (q - 2) q` inverts `x` modulo `q`
because `q` is prime, and exponents of `g` below `q` are determined by the
power. `p` is not proven prime and nothing here needs it.

The hypotheses that remain are about the inputs and the record: bounds below
`q`, that an element passes `member`, that a ciphertext is a lifted
encryption and that a share is honest. Nothing in this file says that a share
is honest, that a proof is sound or that a ciphertext hides its content. -/

namespace SafeVote.Box
open SafeVote.Profile

/-! ## Encryptions multiply -/

/-- A lifted ElGamal encryption of the number `m` under `key` with nonce `r`:
    the pair `g ^ r` and `key ^ r * g ^ m` in the fixed group. -/
abbrev lifted (key r m : Nat) : Cipher := int4096.lifted key r m

/-- The executable `product` is the product of the suite. -/
theorem product_eq (xs : List Cipher) : product xs = int4096.product xs := rfl

/-- A lifted encryption written with `mul` and `power`. -/
theorem lifted_eq (key r m : Nat) :
    lifted key r m = ⟨power g r, mul (power key r) (power g m)⟩ := rfl

/-- The executable `encryption` is the lifted encryption of one or of zero.
    The two branches are reduced by rewriting. Left to the kernel, the
    comparison of `g` with `if true then g else 1` would evaluate `g` from its
    bytes. -/
theorem encryption_lifted (key nonce : Nat) (yes : Bool) :
    encryption key nonce yes = lifted key nonce (if yes then 1 else 0) := by
  cases yes
  · simp only [encryption, Bool.false_eq_true, ↓reduceIte, lifted_eq, power_zero]
  · simp only [encryption, ↓reduceIte, lifted_eq, power_one g_lt_p]

/-- The product law. `Cipher.times` on two lifted encryptions under one key adds
    the nonces and adds the encrypted numbers. -/
theorem lifted_times {key : Nat} (hkey : member key = true) (r₁ m₁ r₂ m₂ : Nat) :
    (lifted key r₁ m₁).times (lifted key r₂ m₂) = lifted key (r₁ + r₂) (m₁ + m₂) :=
  int4096_laws.lifted_times hkey r₁ m₁ r₂ m₂

/-- The executable `product` of lifted encryptions under one key is the lifted
    encryption of the sum, with the sum of the nonces. -/
theorem product_lifted {key : Nat} (hkey : member key = true) (parts : List (Nat × Nat)) :
    product (parts.map fun x => lifted key x.1 x.2) =
      lifted key (parts.map (·.1)).sum (parts.map (·.2)).sum :=
  int4096_laws.product_lifted hkey parts

/-- If column `j` of every voter's last admitted envelope is a lifted encryption
    under one key, column `j` of the aggregate is the lifted encryption of the
    sum of the encrypted numbers. The hypothesis about the envelopes is not
    something the verifier can check. The ballot proofs are meant to enforce it. -/
theorem aggregate_lifted {pin : Bytes} {wanted : Option Lean.Json} {header : Lean.Json}
    {rows : List Lean.Json} {b : Board} {keys : List Bytes} {casts : List Admission}
    (h : Reached pin wanted header rows b keys casts) {j : Nat}
    (hj : j < b.e.widths.sum) {key : Nat} (hkey : member key = true) {parts : List (Nat × Nat)}
    (hparts : (lastBallots keys casts).filterMap (·.votes[j]?) =
      parts.map fun x => lifted key x.1 x.2) :
    b.aggregate[j]? = some (lifted key (parts.map (·.1)).sum (parts.map (·.2)).sum) := by
  rw [aggregate_column h hj, hparts, product_lifted hkey]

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
    `weight i j` and `weight j i`, sum to `s` modulo `q`. `weight` divides by
    the difference of the points with `Nat.powMod x (q - 2) q`. That this
    inverts `x` modulo `q` is `q_inverse`, which holds because `q` is prime. -/
theorem weight_recombines {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j) (s c : Nat) :
    (weight i j * (s + c * i) + weight j i * (s + c * j)) % q = s % q := by
  obtain ⟨hd0, hdq, hsum, kD, hkD⟩ := difference hi hj hij
  obtain ⟨hd0', hdq', -, -⟩ := difference hj hi (Ne.symm hij)
  have hA := q_inverse _ hd0 hdq
  have hB := q_inverse _ hd0' hdq'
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
    (hij : i ≠ j) (s c : Nat) :
    mul (power (power a (s + c * i)) (weight i j)) (power (power a (s + c * j)) (weight j i)) =
      power a s := by
  have hexp : ((s + c * i) * weight i j + (s + c * j) * weight j i) % q = s % q := by
    rw [Nat.mul_comm (s + c * i), Nat.mul_comm (s + c * j)]
    exact weight_recombines hi hj hij s c
  rw [power_power, power_power, power_add,
    power_order ha ((s + c * i) * weight i j + (s + c * j) * weight j i), hexp]
  exact (power_order ha s).symm

/-- What the column check of `columnsOK` computes for a lifted encryption under
    the key `g ^ s` when both shares are the honest ones for a line through `s`. -/
theorem column_value {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j) (s c r n : Nat) :
    mul (mul (power (power (power g r) (s + c * i)) (weight i j))
      (power (power (power g r) (s + c * j)) (weight j i))) (power g n) =
      power g (r * s + n) := by
  have hone : power (power g r) q = 1 := by
    rw [power_power, power_order g_order, Nat.mul_mod_left, power_zero]
  rw [shares_recombine hone hi hj hij, power_power, power_add]

/-- With honest shares the column check accepts exactly the encrypted number,
    both below `q`. The proof uses `g_order`, that the `q`-th power of `g` is
    one, and `g_log`, that exponents of `g` below `q` are determined by the
    power. The honesty of the shares is a hypothesis, written into the
    statement. The share proofs are meant to enforce it. -/
theorem column_check_iff {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j)
    (s c r : Nat) {m n : Nat} (hm : m < q) (hn : n < q) :
    mul (mul (power (power (lifted (power g s) r m).a (s + c * i)) (weight i j))
      (power (power (lifted (power g s) r m).a (s + c * j)) (weight j i))) (power g n) =
      (lifted (power g s) r m).b ↔ n = m := by
  have hb : (lifted (power g s) r m).b = power g (r * s + m) := by
    show mul (power (power g s) r) (power g m) = power g (r * s + m)
    rw [power_power, power_add, Nat.mul_comm s r]
  have ha : (lifted (power g s) r m).a = power g r := rfl
  rw [hb, ha, column_value hi hj hij]
  constructor
  · intro h
    exact g_log n m hn hm (power_cancel g_order h)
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
    a lifted encryption under the key `g ^ s`, and the two shares for that
    column are the aggregate's first component raised to two points of a line
    through `s`. The verifier checks neither directly. The ballot and share
    proofs are meant to enforce them. -/
theorem honest_total {pin : Bytes} {wanted : Option Lean.Json} {header : Lean.Json}
    {rows : List Lean.Json} {b : Board} {keys : List Bytes} {casts : List Admission}
    (h : Reached pin wanted header rows b keys casts) {turnout i j : Nat}
    {xs ys totals : List Nat}
    (hcheck : columnsOK turnout (weight i j) (weight j i) b.aggregate xs ys totals = true)
    (hi : i < q) (hj : j < q) (hij : i ≠ j) (hturnout : turnout < q)
    {k : Nat} (hk : k < b.e.widths.sum) {s c : Nat} {parts : List (Nat × Nat)}
    (hparts : (lastBallots keys casts).filterMap (·.votes[k]?) =
      parts.map fun x => lifted (power g s) x.1 x.2)
    (hsum : (parts.map (·.2)).sum < q) {x y n : Nat}
    (hx : xs[k]? = some x) (hy : ys[k]? = some y) (hn : totals[k]? = some n)
    (hxs : x = power (power g (parts.map (·.1)).sum) (s + c * i))
    (hys : y = power (power g (parts.map (·.1)).sum) (s + c * j)) :
    n = (parts.map (·.2)).sum := by
  have hagg := aggregate_lifted h hk (member_power g_member s) hparts
  obtain ⟨hle, heq⟩ := columnsOK_column hcheck hagg hx hy hn
  rw [hxs, hys] at heq
  exact (column_check_iff hi hj hij s c _ hsum (Nat.lt_of_le_of_lt hle hturnout)).mp heq

end SafeVote.Box
