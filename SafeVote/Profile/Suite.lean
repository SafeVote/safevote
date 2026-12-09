import SafeVote.Profile.Bytes

/-! # A suite: the group the proofs are checked in

The soundness theorems use a short list of facts about the group: how `mul`
and `power` behave on elements that pass the membership test, that the order
`q` has inverses, that the fixed-width encoding of an element determines it,
and that a challenge is a number below `q`. This file states that list once.

* `Suite G` holds the operations. `G` is the type the elements are written
  in. Nothing in it is a proof, so a verifier can run with it.
* `Suite.Laws S` holds the facts. It is a proposition about one suite.

Every theorem under `Profile/Suite` takes a suite and its laws and nothing
else about the group. The fixed 4096-bit group is the suite `int4096`, and
`int4096_laws` proves its laws from `Profile/Parameters.lean` and
`Profile/Group.lean` without an assumption. A second group needs its own
`Suite` and its own proof of `Laws`. The theorems then hold for it as they
stand.

No size is fixed here. The order, the number of bytes of an encoded element,
the number of bytes of an encoded exponent and the way a challenge is derived
from hashed bytes are fields of the suite. -/

namespace SafeVote.Profile

/-- The operations of a group of prime order, as a verifier uses them. -/
structure Suite (G : Type) where
  /-- The order of the group. Exponents, challenges and answers are numbers
      below it. -/
  q : Nat
  /-- The neutral element. -/
  one : G
  /-- The generator. -/
  g : G
  /-- The inverse of the generator. A check divides by `g` with it. -/
  gInv : G
  /-- The group operation. -/
  mul : G → G → G
  /-- The operation repeated: `power a x` is `a` taken `x` times. -/
  power : G → Nat → G
  /-- The membership test a verifier runs on every element it reads. -/
  member : G → Bool
  /-- The number of bytes in the encoding of an element. -/
  eltBytes : Nat
  /-- The fixed-width encoding of an element. Proofs hash elements in it. -/
  encode : G → Bytes
  /-- The number of bytes in the encoding of an exponent. -/
  scalarBytes : Nat
  /-- The challenge derived from the bytes a proof hashes. The suite fixes the
      hash and how its output becomes a number below `q`. A suite whose order
      is longer than one hash output takes more bytes here. -/
  challenge : Bytes → Nat

namespace Suite
variable {G : Type}

/-- The facts about a suite that the soundness theorems use. Each group law is
    asked only of elements that pass `member`.

    `inverse` says that `Nat.powMod x (q - 2) q` inverts every nonzero residue
    of `q`. That holds exactly when `q` is prime. A Pratt certificate proves
    it for a given `q`: see `Lucas.inverse` and `Pratt.check_sound`. -/
structure Laws (S : Suite G) : Prop where
  /-- The order exceeds one. -/
  one_lt_q : 1 < S.q
  /-- Every nonzero residue of the order has an inverse, computed this way. -/
  inverse : ∀ x, 0 < x → x < S.q → x * Nat.powMod x (S.q - 2) S.q % S.q = 1
  /-- An exponent below the order fits the encoding of an exponent. -/
  q_fits : S.q ≤ 256 ^ S.scalarBytes
  member_one : S.member S.one = true
  member_g : S.member S.g = true
  member_gInv : S.member S.gInv = true
  member_mul : ∀ {a b : G}, S.member a = true → S.member b = true →
    S.member (S.mul a b) = true
  member_power : ∀ {a : G}, S.member a = true → ∀ x : Nat, S.member (S.power a x) = true
  mul_assoc : ∀ {a b c : G}, S.member a = true → S.member b = true → S.member c = true →
    S.mul (S.mul a b) c = S.mul a (S.mul b c)
  mul_comm : ∀ {a b : G}, S.member a = true → S.member b = true → S.mul a b = S.mul b a
  mul_one : ∀ {a : G}, S.member a = true → S.mul a S.one = a
  power_zero : ∀ {a : G}, S.member a = true → S.power a 0 = S.one
  power_succ : ∀ {a : G}, S.member a = true → ∀ x : Nat,
    S.power a (x + 1) = S.mul (S.power a x) a
  /-- Every member is annihilated by the order. -/
  order : ∀ {a : G}, S.member a = true → S.power a S.q = S.one
  g_ne_one : S.g ≠ S.one
  gInv_mul : S.mul S.gInv S.g = S.one
  /-- Every element is encoded in `eltBytes` bytes. -/
  encode_size : ∀ a : G, (S.encode a).size = S.eltBytes
  /-- The encoding determines a member. -/
  encode_injective : ∀ {a b : G}, S.member a = true → S.member b = true →
    S.encode a = S.encode b → a = b
  /-- A challenge is a number below the order. -/
  challenge_lt : ∀ m : Bytes, S.challenge m < S.q

/-- Proves that an element built from members with `mul` and `power` is a
    member. The argument is the proof of the suite's laws. -/
syntax "member_of " term:max : tactic

macro_rules
  | `(tactic| member_of $L) =>
    `(tactic| first
      | assumption
      | exact Suite.Laws.member_one $L
      | exact Suite.Laws.member_g $L
      | exact Suite.Laws.member_gInv $L
      | (apply Suite.Laws.member_mul $L <;> member_of $L)
      | (apply Suite.Laws.member_power $L; member_of $L))

namespace Laws
variable {S : Suite G}

/-! ## The order -/

theorem q_pos (L : S.Laws) : 0 < S.q := Nat.lt_trans Nat.zero_lt_one L.one_lt_q

/-- For different numbers below `q`, the difference modulo `q` is not zero. -/
theorem difference_pos (L : S.Laws) {c c' : Nat} (hc : c < S.q) (hc' : c' < S.q) (hne : c ≠ c') :
    0 < (c' + S.q - c) % S.q ∧ (c' + S.q - c) % S.q < S.q := by
  refine ⟨?_, Nat.mod_lt _ L.q_pos⟩
  rcases Nat.lt_or_gt_of_ne hne with h | h
  · rw [show c' + S.q - c = (c' - c) + S.q by omega, Nat.add_mod_right,
      Nat.mod_eq_of_lt (by omega)]
    omega
  · rw [Nat.mod_eq_of_lt (by omega)]
    omega

/-! ## Products -/

theorem one_mul (L : S.Laws) {a : G} (ha : S.member a = true) : S.mul S.one a = a := by
  rw [L.mul_comm L.member_one ha, L.mul_one ha]

theorem mul_mul_mul_comm (L : S.Laws) {a b c d : G} (ha : S.member a = true)
    (hb : S.member b = true) (hc : S.member c = true) (hd : S.member d = true) :
    S.mul (S.mul a b) (S.mul c d) = S.mul (S.mul a c) (S.mul b d) := by
  rw [L.mul_assoc ha hb (L.member_mul hc hd), ← L.mul_assoc hb hc hd, L.mul_comm hb hc,
    L.mul_assoc hc hb hd, ← L.mul_assoc ha hc (L.member_mul hb hd)]

/-! ## Powers -/

theorem power_one (L : S.Laws) {a : G} (ha : S.member a = true) : S.power a 1 = a := by
  rw [show (1 : Nat) = 0 + 1 from rfl, L.power_succ ha 0, L.power_zero ha, L.one_mul ha]

theorem one_power (L : S.Laws) (x : Nat) : S.power S.one x = S.one := by
  induction x with
  | zero => exact L.power_zero L.member_one
  | succ x ih => rw [L.power_succ L.member_one x, ih, L.mul_one L.member_one]

/-- Powers of one element multiply by adding the exponents. -/
theorem power_add (L : S.Laws) {a : G} (ha : S.member a = true) (x y : Nat) :
    S.mul (S.power a x) (S.power a y) = S.power a (x + y) := by
  induction y with
  | zero => rw [L.power_zero ha, L.mul_one (L.member_power ha x), Nat.add_zero]
  | succ y ih =>
    rw [L.power_succ ha y, ← L.mul_assoc (L.member_power ha x) (L.member_power ha y) ha, ih,
      ← Nat.add_assoc, L.power_succ ha (x + y)]

/-- Powers distribute over products. -/
theorem mul_power (L : S.Laws) {a b : G} (ha : S.member a = true) (hb : S.member b = true)
    (x : Nat) : S.power (S.mul a b) x = S.mul (S.power a x) (S.power b x) := by
  induction x with
  | zero =>
    rw [L.power_zero (L.member_mul ha hb), L.power_zero ha, L.power_zero hb,
      L.mul_one L.member_one]
  | succ x ih =>
    rw [L.power_succ (L.member_mul ha hb) x, ih, L.power_succ ha x, L.power_succ hb x,
      L.mul_mul_mul_comm (L.member_power ha x) (L.member_power hb x) ha hb]

/-- A power of a power multiplies the exponents. -/
theorem power_power (L : S.Laws) {a : G} (ha : S.member a = true) (x y : Nat) :
    S.power (S.power a x) y = S.power a (x * y) := by
  induction y with
  | zero => rw [L.power_zero (L.member_power ha x), Nat.mul_zero, L.power_zero ha]
  | succ y ih =>
    rw [L.power_succ (L.member_power ha x) y, ih, L.power_add ha, Nat.mul_succ]

/-- A member only sees exponents modulo `q`. -/
theorem power_order (L : S.Laws) {a : G} (ha : S.member a = true) (k : Nat) :
    S.power a k = S.power a (k % S.q) := by
  have hk : S.power a k = S.power a (k % S.q + S.q * (k / S.q)) := by rw [Nat.mod_add_div]
  rw [hk, ← L.power_add ha, ← L.power_power ha, L.order ha, L.one_power,
    L.mul_one (L.member_power ha _)]

/-- Exponents that agree modulo `q` give the same power. -/
theorem power_congr (L : S.Laws) {a : G} (ha : S.member a = true) {x y : Nat}
    (h : x % S.q = y % S.q) : S.power a x = S.power a y := by
  rw [L.power_order ha x, L.power_order ha y, h]

/-- An exponent that is one modulo `q` gives the element back. -/
theorem power_unit (L : S.Laws) {a : G} (ha : S.member a = true) {x : Nat} (h : x % S.q = 1) :
    S.power a x = a := by
  rw [L.power_order ha x, h, L.power_one ha]

/-- An exponent that is zero modulo `q` gives one. -/
theorem power_null (L : S.Laws) {a : G} (ha : S.member a = true) {x : Nat} (h : x % S.q = 0) :
    S.power a x = S.one := by
  rw [L.power_order ha x, h, L.power_zero ha]

/-- A factor can be cancelled. -/
theorem mul_left_cancel (L : S.Laws) {a x y : G} (ha : S.member a = true)
    (hx : S.member x = true) (hy : S.member y = true) (h : S.mul a x = S.mul a y) : x = y := by
  have hinv : ∀ z, S.member z = true → S.mul (S.power a (S.q - 1)) (S.mul a z) = z := by
    intro z hz
    rw [← L.mul_assoc (L.member_power ha _) ha hz, ← L.power_succ ha,
      Nat.sub_add_cancel L.q_pos, L.order ha, L.one_mul hz]
  rw [← hinv x hx, ← hinv y hy, h]

/-- Exponents can be shifted away: `a ^ (x + n) = a ^ (x + m)` gives `a ^ n = a ^ m`. -/
theorem power_cancel (L : S.Laws) {a : G} (ha : S.member a = true) {x n m : Nat}
    (h : S.power a (x + n) = S.power a (x + m)) : S.power a n = S.power a m := by
  rw [← L.power_add ha, ← L.power_add ha] at h
  exact L.mul_left_cancel (L.member_power ha x) (L.member_power ha n) (L.member_power ha m) h

/-! ## The order of an element

Because the order `q` has inverses, a member other than one has order exactly
`q`. This is where the proofs use that `q` is prime. -/

/-- No exponent strictly between zero and `q` takes a member other than one to
    one. -/
theorem power_ne_one (L : S.Laws) {a : G} (ha : S.member a = true) (h1 : a ≠ S.one) {d : Nat}
    (hd0 : 0 < d) (hdq : d < S.q) : S.power a d ≠ S.one := by
  intro h
  apply h1
  calc a = S.power a (d * Nat.powMod d (S.q - 2) S.q) :=
        (L.power_unit ha (L.inverse d hd0 hdq)).symm
    _ = S.power (S.power a d) (Nat.powMod d (S.q - 2) S.q) := (L.power_power ha _ _).symm
    _ = S.one := by rw [h, L.one_power]

/-- Exponents below `q` of a member other than one are determined by the power. -/
theorem power_injective (L : S.Laws) {a : G} (ha : S.member a = true) (h1 : a ≠ S.one)
    {x y : Nat} (hx : x < S.q) (hy : y < S.q) (h : S.power a x = S.power a y) : x = y := by
  have key : ∀ x y : Nat, x < y → y < S.q → S.power a x = S.power a y → False := by
    intro x y hxy hy h
    have h' : S.power a (x + (y - x)) = S.power a (x + 0) := by
      rw [Nat.add_zero, h, show x + (y - x) = y by omega]
    have hone := L.power_cancel ha h'
    rw [L.power_zero ha] at hone
    exact L.power_ne_one ha h1 (by omega) (by omega) hone
  rcases Nat.lt_trichotomy x y with hlt | heq | hgt
  · exact absurd h (fun h => key x y hlt hy h)
  · exact heq
  · exact absurd h.symm (fun h => key y x hgt hx h)

/-- Two powers of a member other than one are equal exactly when the exponents
    agree modulo `q`. -/
theorem power_eq_power_iff (L : S.Laws) {a : G} (ha : S.member a = true) (h1 : a ≠ S.one)
    (x y : Nat) : S.power a x = S.power a y ↔ x % S.q = y % S.q := by
  constructor
  · intro h
    rw [L.power_order ha x, L.power_order ha y] at h
    exact L.power_injective ha h1 (Nat.mod_lt _ L.q_pos) (Nat.mod_lt _ L.q_pos) h
  · exact L.power_congr ha

/-- Exponents of the generator below `q` are determined by the power. A total
    below `q` is read off a power of `g` this way. -/
theorem g_log (L : S.Laws) {x y : Nat} (hx : x < S.q) (hy : y < S.q)
    (h : S.power S.g x = S.power S.g y) : x = y :=
  L.power_injective L.member_g L.g_ne_one hx hy h

/-- Dividing by the generator and multiplying by it cancel. -/
theorem mul_gInv_mul (L : S.Laws) {a : G} (ha : S.member a = true) :
    S.mul (S.mul a S.gInv) S.g = a := by
  rw [L.mul_assoc ha L.member_gInv L.member_g, L.gInv_mul, L.mul_one ha]

theorem mul_g_gInv (L : S.Laws) {a : G} (ha : S.member a = true) :
    S.mul (S.mul a S.g) S.gInv = a := by
  rw [L.mul_assoc ha L.member_g L.member_gInv, L.mul_comm L.member_g L.member_gInv, L.gInv_mul,
    L.mul_one ha]

end Laws
end Suite
end SafeVote.Profile
