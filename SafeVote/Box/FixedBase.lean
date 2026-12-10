import SafeVote.Box.Joint
import SafeVote.Box.Simulated

/-! Fixed-base powers for the native ballot preparation equivalence tests.
    Build the rows from a public base. Every scalar consumes every row in
    order, without a scalar-indexed lookup. Lean Nat arithmetic, including
    reduction and normalization, still has variable timing. -/
namespace SafeVote.Box.FixedBase
open SafeVote.Profile

private structure Row where
  x : Nat
  y : Nat
  z : Nat
  bias : Nat

-- For a digit d in [0,3] exactly one weight is 3 and the others are
-- 2. Subtract twice the row sum. Keep the identity at full width too.
private def weight (d i : Nat) := 3 - ((d + 4 - i) % 4 + 3) / 4

private def select (r : Row) (d : Nat) :=
  p + weight d 0 + weight d 1 * r.x + weight d 2 * r.y + weight d 3 * r.z - r.bias

private def row (x : Nat) : Row :=
  let y := PublicProof.reducedMul x x
  let z := PublicProof.reducedMul y x
  ⟨x, y, z, 2 * (1 + x + y + z)⟩

private def build (x : Nat) : Nat → List Row
  | 0 => []
  | n + 1 =>
    let r := row x
    r :: build (PublicProof.reducedMul r.y r.y) n

private def eval : List Row → Nat → Nat
  | [], _ => 1 % p
  | r :: rs, n => PublicProof.reducedMul (select r (n % 4)) (eval rs (n / 4))

private theorem select_eq (a d : Nat) (hd : d < 4) :
    select (row (a % p)) d % p = a ^ d % p := by
  have h : d = 0 ∨ d = 1 ∨ d = 2 ∨ d = 3 := by omega
  rcases h with rfl|rfl|rfl|rfl <;> simp only [select, row, weight, Nat.reduceAdd,
    Nat.reduceSub, Nat.reduceMod, Nat.reduceDiv]
  · simp [show ∀ x y z : Nat, p + 3 + 2*x + 2*y + 2*z - 2*(1+x+y+z) = p+1 by intros; omega]
  · simp [show ∀ x y z : Nat, p + 2 + 3*x + 2*y + 2*z - 2*(1+x+y+z) = p+x by intros; omega]
  · simp [show ∀ x y z : Nat, p + 2 + 2*x + 3*y + 2*z - 2*(1+x+y+z) = p+y by intros; omega,
      PublicProof.reducedMul, mul, Nat.pow_two]
  · simp [show ∀ x y z : Nat, p + 2 + 2*x + 2*y + 3*z - 2*(1+x+y+z) = p+z by intros; omega,
      PublicProof.reducedMul, mul, Nat.pow_succ a 2, Nat.pow_two]

private theorem next_eq (a : Nat) :
    PublicProof.reducedMul (row (a % p)).y (row (a % p)).y = a ^ 4 % p := by
  rw [show 4 = 2 * 2 from rfl, Nat.pow_mul]
  simp only [row, PublicProof.reducedMul, mul, Nat.pow_two, Nat.mod_mul_mod, Nat.mul_mod_mod]

private theorem eval_eq (a k n : Nat) (hn : n < 4^k) :
    eval (build (a % p) k) n = a^n % p := by
  induction k generalizing a n with
  | zero =>
    have : n = 0 := by simpa using hn
    simp [this, build, eval]
  | succ k ih =>
    rw [Nat.pow_succ] at hn
    rw [build, eval, next_eq, ih _ _ (by omega), PublicProof.reducedMul, mul,
      Nat.mul_mod, select_eq _ _ (by omega), Nat.mod_mod, Nat.mod_mul_mod, Nat.mul_mod_mod,
      ← Nat.pow_mul, ← Nat.pow_add, Nat.mod_add_div]

private def applyRows (a : Nat) (rows : List Row) (n : Nat) :=
  if n < 4^128 then eval rows n else power a n

private theorem powers_eq (a : Nat) : applyRows a (build (a % p) 128) = power a := by
  funext n
  unfold applyRows
  split
  · rw [eval_eq _ _ _ ‹_›, power, Nat.powMod_def]
  · rfl

private def simulate (key : Nat) (left right : Nat → Nat) (nonce : Nat)
    (yes : Bool) (sim : Response) (_ : { x // x = encryption key nonce yes }) : Bytes :=
  let w := (sim.v + nonce * sim.c) % q
  let delta := if yes then sim.c else ((q - 1) * sim.c) % q
  point (left w) ++ point (mul (right w) (left delta))

private theorem simulate_eq {key : Nat} (hkey : power key q = 1)
    {left right : Nat → Nat} (l : left = power g) (r : right = power key) :
    simulate key left right = simulated key := by
  subst left right
  funext nonce yes sim ct
  obtain ⟨_, rfl⟩ := ct
  exact (simulated_commitments hkey nonce yes sim).symm

/-- Capture the tables outside the scalar functions. A partial application
    of a curried power function would instead rebuild the table per scalar.
    Wider exponents preserve the usual operation on the entire Nat. -/
def bases (key : Nat) : Bases key :=
  let generator := build (g % p) 128
  let election := build (key % p) 128
  let left := applyRows g generator
  let right := applyRows key election
  if h : power key q = 1 then
    ⟨left, right, simulate key left right, powers_eq g, powers_eq key,
      simulate_eq h (powers_eq g) (powers_eq key)⟩
  else .standard key

end SafeVote.Box.FixedBase
