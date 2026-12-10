import SafeVote.Box.Aggregate
import SafeVote.Profile.Int4096

/-! # The arithmetic behind the tally

`Board.aggregate` multiplies ciphertexts and `columnsOK` raises two shares to
the weights from `weight`. This file states what that arithmetic computes.

The box shares its key by a line, so two guardians open a tally. `weight`
gives the Lagrange weights of a quorum of two (`weights_pair`) and
`columnsOK` is the column check of the suite for two share sets
(`columnsOK_eq`). The identity behind the weights is proven for any quorum in
`Profile/Interpolation.lean`, and `weight_recombines` is that identity for
two points.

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
  · simp only [encryption_eq, Bool.false_eq_true, ↓reduceIte, lifted_eq, power_zero]
  · simp only [encryption_eq, ↓reduceIte, lifted_eq, power_one g_lt_p]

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

/-- `weight i j` is the factor `j / (j - i)` that `lagrange` multiplies. -/
theorem weight_eq (i j : Nat) : weight i j = ratio q i j := rfl

/-- The weights of two different guardians are the Lagrange weights of the
    quorum of the two. -/
theorem weights_pair {i j : Nat} (hij : i ≠ j) :
    int4096.weights [i, j] = [weight i j, weight j i] := by
  obtain ⟨h1, h2⟩ := lagrange_pair q hij
  show [lagrange q [i, j] i, lagrange q [i, j] j] = [weight i j, weight j i]
  rw [h1, h2]
  rfl

/-- Two factors recombined by the suite are the product `columnsOK` forms. -/
theorem recombine_pair (u v x y : Nat) :
    int4096.recombine [u, v] [x, y] = mul (power x u) (power y v) := by
  show mul (power x u) (mul (power y v) 1) = mul (power x u) (power y v)
  rw [mul_one (power_lt _ _)]

/-- The column equation of `columnsOK` is the column check of the suite for
    two share sets. -/
theorem columnOK_pair {turnout u v : Nat} {ct : Cipher} {x y n : Nat} (hn : n ≤ turnout)
    (h : mul (mul (power x u) (power y v)) (power g n) = ct.b) :
    int4096.columnOK turnout [u, v] ct [x, y] n = true :=
  Suite.columnOK_iff.mpr ⟨hn, rfl, by rw [recombine_pair]; exact h⟩

/-- The Lagrange identity for `weight`. Take a line with value `s` at zero and
    slope `c`. Its values at two different points `i` and `j`, weighted by
    `weight i j` and `weight j i`, sum to `s` modulo `q`. This is
    `lagrange_interpolation` for a quorum of two. `weight` divides by the
    difference of the points with `Nat.powMod x (q - 2) q`. That this inverts
    `x` modulo `q` is `q_inverse`, which holds because `q` is prime. -/
theorem weight_recombines {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j) (s c : Nat) :
    (weight i j * (s + c * i) + weight j i * (s + c * j)) % q = s % q :=
  ratio_line one_lt_q q_inverse hi hj hij s c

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

/-- `columnsOK` is the column check of the suite for two share sets. -/
theorem columnsOK_eq (turnout u v : Nat) (cts : List Cipher) (xs ys ns : List Nat) :
    columnsOK turnout u v cts xs ys ns = int4096.columnsOK turnout [u, v] cts [xs, ys] ns := by
  induction cts generalizing xs ys ns with
  | nil => cases ns <;> cases xs <;> cases ys <;> rfl
  | cons ct cts ih =>
    cases ns with
    | nil => cases xs <;> cases ys <;> rfl
    | cons n ns =>
      cases xs with
      | nil => cases ys <;> rfl
      | cons x xs =>
        cases ys with
        | nil => rfl
        | cons y ys =>
          rw [columnsOK, Suite.columnsOK, ih]
          simp only [List.all_cons, List.all_nil, List.isEmpty_cons, Bool.not_false, Bool.and_true,
            Bool.true_and, List.filterMap_cons, List.head?_cons, List.filterMap_nil, List.map_cons,
            List.map_nil, List.tail_cons, Suite.columnOK, List.length_cons, List.length_nil,
            beq_self_eq_true, recombine_pair]

/-- One column of an accepted `columnsOK` check: the total is at most the
    turnout and satisfies the column equation. -/
theorem columnsOK_column {turnout u v : Nat} {cts : List Cipher} {xs ys ns : List Nat}
    (h : columnsOK turnout u v cts xs ys ns = true) {k : Nat} {ct : Cipher} {x y n : Nat}
    (hct : cts[k]? = some ct) (hx : xs[k]? = some x) (hy : ys[k]? = some y)
    (hn : ns[k]? = some n) :
    n ≤ turnout ∧ mul (mul (power x u) (power y v)) (power g n) = ct.b := by
  rw [columnsOK_eq] at h
  obtain ⟨ds, hds, hcol⟩ := Suite.columnsOK_column h hct hn
  rw [List.map_cons, List.map_cons, List.map_nil, hx, hy] at hds
  have hfactors : [x, y] = ds := (List.map_inj_right fun _ _ => Option.some.inj).mp hds
  subst hfactors
  obtain ⟨hle, -, heq⟩ := Suite.columnOK_iff.mp hcol
  rw [recombine_pair] at heq
  exact ⟨hle, heq⟩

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
