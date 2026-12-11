import SafeVote.Profile.Crypto
import SafeVote.Profile.Prime

/-! # The fixed group parameters

`p`, `q` and `g` are three fixed numbers. This file proves the facts about them
that the tally arithmetic and the soundness proofs use, so that no theorem
about a record has to assume one. The computations are `decide +kernel`: Lean's
kernel evaluates them itself, so they add nothing to what the proofs rest on.

* `q` is `2 ^ 256 - 189` and it is prime. The proof is a Pratt certificate: a
  witness for Lucas's test for `q` and for every prime the test needs, down to
  two. The certificate was found by factoring outside Lean, and
  `scripts/pratt-certificate.py` finds it again. Nothing about that search is
  trusted, because the kernel runs `Pratt.check` on every line.
* `q` lies between `2 ^ 32` and `2 ^ 256`.
* `Nat.powMod x (q - 2) q` inverts every nonzero residue `x` of `q`.
* `1 < g < p < 256 ^ 512`, and the `q`-th power of `g` is one modulo `p`.
* An element whose `q`-th power is one modulo `p`, other than one itself, has
  order exactly `q`. Its powers with exponents below `q` are all different.

`p` is not proven prime and nothing here assumes it. Every statement is about
the powers of one element modulo `p`, and for those the modulus may be any
number. In particular nothing here says that every number that passes `member`
is a power of `g`. The usual argument for that uses that `p` is prime. -/

namespace SafeVote.Profile

/-! ## The order `q` -/

/-- A Pratt certificate for `q`, largest prime first. Each line names a prime,
    a witness for Lucas's test, and the prime factors of the prime minus one
    with their exponents. Every factor other than two has its own line below.

    The lines were found by factoring outside Lean. To find them again, run
    `python3 scripts/pratt-certificate.py` from the repository root. It factors
    each prime minus one by trial division and Pollard's `p - 1` method, takes
    the least witness and prints the lines that stand between the brackets
    here. It needs the Python standard library alone and a few seconds.

    The script is not trusted and neither is any other search. The lines are
    data, and `qCertificate_ok` is what checks them. -/
def qCertificate : List Pratt.Line := [
  ⟨115792089237316195423570985008687907853269984665640564039457584007913129639747, 2,
    [(2, 1), (3, 1), (29, 1), (222587, 1), (1521613, 1), (4463413, 1),
     (440208639276132997491800604758226661590679912188273141493, 1)]⟩,
  ⟨440208639276132997491800604758226661590679912188273141493, 2,
    [(2, 2), (3, 1), (7, 1), (13, 1), (1219974856409, 1), (23236691026952546459, 1),
     (14220365526706201077871, 1)]⟩,
  ⟨14220365526706201077871, 6,
    [(2, 1), (3, 2), (5, 1), (23, 1), (2221, 1), (36151, 1), (87881, 1), (973591, 1)]⟩,
  ⟨23236691026952546459, 2, [(2, 1), (7, 1), (41, 1), (587, 1), (68964293214041, 1)]⟩,
  ⟨68964293214041, 12, [(2, 3), (5, 1), (7, 1), (246301047193, 1)]⟩,
  ⟨1219974856409, 6, [(2, 3), (7, 1), (11, 1), (3761, 1), (526583, 1)]⟩,
  ⟨246301047193, 5, [(2, 3), (3, 1), (10262543633, 1)]⟩,
  ⟨10262543633, 3, [(2, 4), (11, 1), (83, 1), (702529, 1)]⟩,
  ⟨4463413, 2, [(2, 2), (3, 1), (371951, 1)]⟩,
  ⟨1521613, 2, [(2, 2), (3, 3), (73, 1), (193, 1)]⟩,
  ⟨973591, 13, [(2, 1), (3, 1), (5, 1), (17, 1), (23, 1), (83, 1)]⟩,
  ⟨702529, 23, [(2, 6), (3, 1), (3659, 1)]⟩,
  ⟨526583, 5, [(2, 1), (7, 1), (29, 1), (1297, 1)]⟩,
  ⟨371951, 13, [(2, 1), (5, 2), (43, 1), (173, 1)]⟩,
  ⟨222587, 2, [(2, 1), (7, 1), (13, 1), (1223, 1)]⟩,
  ⟨87881, 3, [(2, 3), (5, 1), (13, 3)]⟩,
  ⟨36151, 3, [(2, 1), (3, 1), (5, 2), (241, 1)]⟩,
  ⟨3761, 3, [(2, 4), (5, 1), (47, 1)]⟩,
  ⟨3659, 2, [(2, 1), (31, 1), (59, 1)]⟩,
  ⟨2221, 2, [(2, 2), (3, 1), (5, 1), (37, 1)]⟩,
  ⟨1297, 10, [(2, 4), (3, 4)]⟩,
  ⟨1223, 5, [(2, 1), (13, 1), (47, 1)]⟩,
  ⟨587, 2, [(2, 1), (293, 1)]⟩,
  ⟨293, 2, [(2, 2), (73, 1)]⟩,
  ⟨241, 7, [(2, 4), (3, 1), (5, 1)]⟩,
  ⟨193, 5, [(2, 6), (3, 1)]⟩,
  ⟨173, 2, [(2, 2), (43, 1)]⟩,
  ⟨83, 2, [(2, 1), (41, 1)]⟩,
  ⟨73, 5, [(2, 3), (3, 2)]⟩,
  ⟨59, 2, [(2, 1), (29, 1)]⟩,
  ⟨47, 5, [(2, 1), (23, 1)]⟩,
  ⟨43, 3, [(2, 1), (3, 1), (7, 1)]⟩,
  ⟨41, 6, [(2, 3), (5, 1)]⟩,
  ⟨37, 2, [(2, 2), (3, 2)]⟩,
  ⟨31, 3, [(2, 1), (3, 1), (5, 1)]⟩,
  ⟨29, 2, [(2, 2), (7, 1)]⟩,
  ⟨23, 5, [(2, 1), (11, 1)]⟩,
  ⟨17, 3, [(2, 4)]⟩,
  ⟨13, 2, [(2, 2), (3, 1)]⟩,
  ⟨11, 2, [(2, 1), (5, 1)]⟩,
  ⟨7, 3, [(2, 1), (3, 1)]⟩,
  ⟨5, 2, [(2, 2)]⟩,
  ⟨3, 2, [(2, 1)]⟩
]

/-- The kernel runs the checker on every line of the certificate. -/
theorem qCertificate_ok : Pratt.check qCertificate = true := by decide +kernel

/-- Two passes Lucas's test for `q`. This is the first line of the certificate. -/
theorem q_lucas : Lucas q 2 := by
  have h := Pratt.check_sound qCertificate_ok _ (List.mem_cons_self ..)
  rw [q_value]
  exact h

/-- `q` is prime. -/
theorem q_prime : Prime q := q_lucas.prime

/-- `q` is positive. -/
theorem q_pos : 0 < q := Nat.lt_of_lt_of_le (by decide) q_prime.1

/-- `q` exceeds one. -/
theorem one_lt_q : 1 < q := q_prime.1

/-- `q` exceeds `2 ^ 32`, the bound on the declared roll and on a guardian
    index. -/
theorem q_large : 2 ^ 32 < q := by
  rw [q_value]
  decide

/-- `q` is below `2 ^ 256`, so it fits in 32 bytes. -/
theorem q_fits : q < 2 ^ 256 := by
  rw [q_value]
  decide

/-- A product divisible by `q` has a factor divisible by `q`. -/
theorem q_dvd_mul {a b : Nat} (h : q ∣ a * b) : q ∣ a ∨ q ∣ b := q_prime.dvd_mul h

/-- Fermat's little theorem for `q`. -/
theorem q_fermat {x : Nat} (h0 : 0 < x) (hx : x < q) : x ^ (q - 1) % q = 1 :=
  q_lucas.fermat h0 hx

/-- `Nat.powMod x (q - 2) q` inverts every nonzero residue `x` of `q`.
    This gives the law `inverse` of the suite `int4096`, which
    special soundness uses to invert a difference of two challenges. -/
theorem q_inverse : ∀ x, 0 < x → x < q → x * Nat.powMod x (q - 2) q % q = 1 := by
  intro x h0 hx
  rw [Nat.powMod_def]
  exact q_lucas.inverse h0 hx

/-- The same for any number that `q` does not divide. -/
theorem q_inverse_of_mod_ne_zero {x : Nat} (h : x % q ≠ 0) :
    x * Nat.powMod x (q - 2) q % q = 1 := by
  have h1 := q_inverse (x % q) (Nat.pos_of_ne_zero h) (Nat.mod_lt _ q_pos)
  rw [Nat.powMod_def] at h1 ⊢
  rw [← Nat.pow_mod, Nat.mod_mul_mod] at h1
  exact h1

/-! ## The numbers the byte strings spell

`ElectionGuard.standardGroup` writes `p` and `g` as 128 limbs of 32 bits, each
appended to a byte string as four bytes, and `num` reads the 512 bytes back.
The kernel can run that, but every append copies the bytes so far and one
evaluation takes seconds. The value of the limbs is the same number and takes
one pass. -/

/-- The bytes of 32-bit limbs, most significant first. -/
def limbBytes (ws : Array UInt32) : Bytes :=
  ws.foldl (fun bytes w => bytes ++ ElectionGuard.be32 w) ByteArray.empty

/-- The number spelled by 32-bit limbs, most significant first. -/
def limbValue (ws : Array UInt32) : Nat := ws.foldl (fun n w => n * 4294967296 + w.toNat) 0

/- Fold the four bytes before substituting the shifts. Keeping these reductions
   separate also lets the independent kernel check the proof on a bounded stack. -/
private theorem num_append_four (bytes : Bytes) (a b c d : UInt8) :
    num (bytes ++ ⟨#[a, b, c, d]⟩) =
      (((num bytes * 256 + a.toNat) * 256 + b.toNat) * 256 + c.toNat) * 256 + d.toNat := by
  simp only [num, ByteArray.data_append, Array.foldl_append, List.foldl_toArray',
    List.foldl_cons, List.foldl_nil]

private theorem num_append_be32 (bytes : Bytes) (w : UInt32) :
    num (bytes ++ ElectionGuard.be32 w) = num bytes * 4294967296 + w.toNat := by
  have hw := w.toNat_lt
  rw [ElectionGuard.be32, num_append_four]
  simp only [UInt32.toNat_toUInt8, UInt32.toNat_shiftRight, Nat.shiftRight_eq_div_pow,
    UInt32.toNat_ofNat, Nat.reducePow, Nat.reduceMod]
  omega

private theorem num_foldl_be32 (ws : List UInt32) (bytes : Bytes) :
    num (ws.foldl (fun bytes w => bytes ++ ElectionGuard.be32 w) bytes) =
      ws.foldl (fun n w => n * 4294967296 + w.toNat) (num bytes) := by
  induction ws generalizing bytes with
  | nil => rfl
  | cons w ws ih => rw [List.foldl_cons, List.foldl_cons, ih, num_append_be32]

/-- `num` reads the bytes of limbs as the value of the limbs. -/
theorem num_limbBytes (ws : Array UInt32) : num (limbBytes ws) = limbValue ws := by
  rw [limbBytes, limbValue, ← Array.foldl_toList, ← Array.foldl_toList, num_foldl_be32]
  rfl

/-! ## The modulus `p` and the generator `g` -/

/-- What the kernel computes about `p` and `g`, in one evaluation. This is the
    only place where the kernel raises `g` to `q`. `standardGroup` builds each
    byte string with a function that unfolds to the same term as `limbBytes`.
    The goal is restated with `limbBytes`, `num_limbBytes` turns both numbers
    into the values of their limbs, and the kernel computes on those. -/
private theorem g_computed :
    1 < g ∧ g < p ∧ p < 256 ^ 512 ∧ Nat.powMod g q p = 1 := by
  unfold p g ElectionGuard.standardGroup
  dsimp only
  show 1 < num (limbBytes _) ∧ num (limbBytes _) < num (limbBytes _) ∧
    num (limbBytes _) < 256 ^ 512 ∧ Nat.powMod (num (limbBytes _)) q (num (limbBytes _)) = 1
  rw [num_limbBytes, num_limbBytes]
  decide +kernel

/-- `g` exceeds one. -/
theorem one_lt_g : 1 < g := g_computed.1

/-- `g` is below `p`. -/
theorem g_lt_p : g < p := g_computed.2.1

/-- `g` is positive. -/
theorem g_pos : 0 < g := Nat.lt_trans (by decide) one_lt_g

/-- `g` is not one. -/
theorem g_ne_one : g ≠ 1 := Nat.ne_of_gt one_lt_g

/-- `p` exceeds one, so one is its own residue modulo `p`. -/
theorem one_lt_p : 1 < p := Nat.lt_trans one_lt_g g_lt_p

/-- `p` is positive. -/
theorem p_pos : 0 < p := Nat.lt_trans Nat.zero_lt_one one_lt_p

/-- `p` is below `256 ^ 512`, so a residue modulo `p` fits the 512 bytes of
    `point`. -/
theorem p_fits : p < 256 ^ 512 := g_computed.2.2.1

/-- The `q`-th power of `g` is one modulo `p`. -/
theorem g_order : power g q = 1 := g_computed.2.2.2

/-! ## Elements of order `q`

`p` is not assumed prime in this section or anywhere else. -/

/-- An element whose `q`-th power is one and which is not one itself has order
    exactly `q`: its `k`-th power is one only for the multiples `k` of `q`. -/
theorem power_eq_one_iff {a : Nat} (ha : power a q = 1) (h1 : a % p ≠ 1) (k : Nat) :
    power a k = 1 ↔ q ∣ k := by
  simp only [power, Nat.powMod_def] at ha ⊢
  exact pow_eq_one_iff_of_prime_order q_prime ha h1 k

/-- Two powers of such an element are equal exactly when the exponents agree
    modulo `q`. -/
theorem power_eq_power_iff {a : Nat} (ha : power a q = 1) (h1 : a % p ≠ 1) (x y : Nat) :
    power a x = power a y ↔ x % q = y % q := by
  simp only [power, Nat.powMod_def] at ha ⊢
  exact pow_eq_pow_iff_of_prime_order q_prime ha h1 x y

/-- Exponents of such an element below `q` are determined by the power. -/
theorem power_injective {a : Nat} (ha : power a q = 1) (h1 : a % p ≠ 1) :
    ∀ x y, x < q → y < q → power a x = power a y → x = y := by
  intro x y hx hy h
  simp only [power, Nat.powMod_def] at ha h
  exact pow_injective_of_prime_order q_prime ha h1 hx hy h

/-- What the membership test `member` checks. -/
theorem member_iff {a : Nat} : member a = true ↔ 0 < a ∧ a < p ∧ power a q = 1 := by
  simp only [member, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq, and_assoc]

/-- A number that passes `member` and is not one has order exactly `q`. -/
theorem member_power_eq_power_iff {a : Nat} (ha : member a = true) (h1 : a ≠ 1) (x y : Nat) :
    power a x = power a y ↔ x % q = y % q := by
  obtain ⟨-, hlt, hq⟩ := member_iff.mp ha
  exact power_eq_power_iff hq (by rw [Nat.mod_eq_of_lt hlt]; exact h1) x y

/-- `g` passes the membership test. -/
theorem g_member : member g = true := member_iff.mpr ⟨g_pos, g_lt_p, g_order⟩

/-- Two powers of `g` are equal exactly when the exponents agree modulo `q`. -/
theorem g_power_eq_iff (x y : Nat) : power g x = power g y ↔ x % q = y % q :=
  member_power_eq_power_iff g_member g_ne_one x y

/-- Exponents of `g` below `q` are determined by the power. This gives
    uniqueness for a tally total bounded strictly below `q`. -/
theorem g_log : ∀ x y, x < q → y < q → power g x = power g y → x = y := by
  intro x y hx hy h
  have hmod := (g_power_eq_iff x y).mp h
  rwa [Nat.mod_eq_of_lt hx, Nat.mod_eq_of_lt hy] at hmod

end SafeVote.Profile
