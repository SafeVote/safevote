import SafeVote.Box.Arithmetic
import SafeVote.Profile.Parameters

/-! # The tally arithmetic for the standard group

`Arithmetic.lean` carries each fact about the group as a hypothesis: that `p`
exceeds one, that the `q`-th power of `g` is one, that `Nat.powMod x (q - 2) q`
inverts `x` modulo `q`, and that exponents of `g` below `q` are determined by
the power. `Parameters.lean` proves the four for the fixed `p`, `q` and `g` of
`ElectionGuard.standardGroup`. Here the theorems are stated again without
them, each under its old name with `_standard` added.

The hypotheses that remain are about the inputs and the record, not about the
three numbers: bounds below `q`, that a ciphertext is a lifted encryption,
that a share is honest, and in `shares_recombine_standard` that the `q`-th
power of the element `a` is one. `p` is not proven prime and no theorem here
needs it. -/

namespace SafeVote.Box
open SafeVote.Profile

/-- `product_lifted` with `1 < p` proven. -/
theorem product_lifted_standard (key : Nat) (parts : List (Nat × Nat)) :
    product (parts.map fun x => lifted key x.1 x.2) =
      lifted key (parts.map (·.1)).sum (parts.map (·.2)).sum :=
  product_lifted one_lt_p key parts

/-- `aggregate_lifted` with `1 < p` proven. If column `j` of every voter's last
    admitted envelope is a lifted encryption under one key, column `j` of the
    aggregate is the lifted encryption of the sum. -/
theorem aggregate_lifted_standard {pin : Bytes} {wanted : Option Lean.Json} {header : Lean.Json}
    {rows : List Lean.Json} {b : Board} {keys : List Bytes} {casts : List Admission}
    (h : Reached pin wanted header rows b keys casts) {j : Nat}
    (hj : j < b.e.widths.sum) {key : Nat} {parts : List (Nat × Nat)}
    (hparts : (lastBallots keys casts).filterMap (·.votes[j]?) =
      parts.map fun x => lifted key x.1 x.2) :
    b.aggregate[j]? = some (lifted key (parts.map (·.1)).sum (parts.map (·.2)).sum) :=
  aggregate_lifted h one_lt_p hj hparts

/-- `weight_recombines` with the inverse proven. The values of a line at two
    different points below `q`, multiplied by the two weights, sum to its value
    at zero modulo `q`. -/
theorem weight_recombines_standard {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j)
    (s c : Nat) : (weight i j * (s + c * i) + weight j i * (s + c * j)) % q = s % q :=
  weight_recombines hi hj hij q_inverse s c

/-- `shares_recombine` with the inverse proven. Two shares of a line recombine
    in the exponent of any element whose `q`-th power is one. -/
theorem shares_recombine_standard {a i j : Nat} (ha : power a q = 1) (hi : i < q) (hj : j < q)
    (hij : i ≠ j) (s c : Nat) :
    mul (power (power a (s + c * i)) (weight i j)) (power (power a (s + c * j)) (weight j i)) =
      power a s :=
  shares_recombine ha hi hj hij q_inverse s c

/-- `column_value` with the group facts proven. -/
theorem column_value_standard {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j)
    (s c r n : Nat) :
    mul (mul (power (power (power g r) (s + c * i)) (weight i j))
      (power (power (power g r) (s + c * j)) (weight j i))) (power g n) =
      power g (r * s + n) :=
  column_value g_order hi hj hij q_inverse s c r n

/-- `column_check_iff` with the group facts proven. With honest shares of the
    key the column check accepts exactly the encrypted number, both below `q`.
    The honesty of the shares is still a hypothesis, written into the statement. -/
theorem column_check_iff_standard {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j)
    (s c r : Nat) {m n : Nat} (hm : m < q) (hn : n < q) :
    mul (mul (power (power (lifted (power g s) r m).a (s + c * i)) (weight i j))
      (power (power (lifted (power g s) r m).a (s + c * j)) (weight j i))) (power g n) =
      (lifted (power g s) r m).b ↔ n = m :=
  column_check_iff g_order g_log hi hj hij q_inverse s c r hm hn

/-- `honest_total` with the group facts proven. The reported total of column
    `k` is the sum of the encrypted votes when column `k` of every voter's last
    admitted envelope is a lifted encryption under the key `g ^ s` and the two
    shares for that column are the honest ones for a line through `s`. Those
    two conditions remain hypotheses. The verifier does not check them
    directly. The ballot and share proofs are meant to enforce them. -/
theorem honest_total_standard {pin : Bytes} {wanted : Option Lean.Json} {header : Lean.Json}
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
    n = (parts.map (·.2)).sum :=
  honest_total h hcheck one_lt_p g_order g_log q_inverse hi hj hij hturnout hk hparts hsum hx hy hn
    hxs hys

end SafeVote.Box
