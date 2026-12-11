import SafeVote.Profile.Group

/-! Research lemma for two accepted sides of the same opened copy. The group
    equations are the integer suite's; the digest and byte reader are premises. -/
namespace SafeVote.Research.ShadowFork
open Profile

structure Perm (n : Nat) where
  src : Fin n → Fin n
  inv : Fin n → Fin n
  forward : ∀ i, src (inv i) = i
  backward : ∀ i, inv (src i) = i

def reblind (key : Nat) (c : Cipher) (r : Nat) : Cipher :=
  ⟨mul c.a (power g r),mul c.b (power key r)⟩

abbrev Rows (n w : Nat) := Fin n → Fin w → Cipher

structure Opening (key : Nat) (src shadow : Rows n w) where
  perm : Perm n
  coins : Fin n → Fin w → Nat
  bounded : ∀ i j, coins i j < q
  links : ∀ i j, reblind key (src (perm.src i) j) (coins i j) = shadow i j

private theorem removeMask {base a b r t : Nat} (order : power base q = 1)
    (small : b < p) (tq : t < q) (same : mul a (power base r) = mul b (power base t)) :
    mul a (power base ((r+(q-t))%q)) = b := by
  rw [← power_order order, ← power_add, ← mul_assoc, same, mul_assoc, power_add,
    show t + (q - t) = q by omega, order, mul_comm, one_mul small]

private theorem cipher_ext {x y : Cipher} (a : x.a = y.a) (b : x.b = y.b) : x = y := by
  cases x; cases y; simp_all

/-- A shared shadow opened from both endpoints gives one permutation and a
    canonical re-encryption exponent for every ciphertext in every output row. -/
theorem extract {key : Nat} {input output shadow : Rows n w}
    (order : power key q = 1) (small : ∀ i j, (output i j).a < p ∧ (output i j).b < p)
    (l : Opening key input shadow) (r : Opening key output shadow) :
    ∃ (perm : Perm n) (coins : Fin n → Fin w → Nat), ∀ i j,
      coins i j < q ∧ reblind key (input (perm.src i) j) (coins i j) = output i j := by
  let perm : Perm n := {
    src := fun i => l.perm.src (r.perm.inv i)
    inv := fun i => r.perm.src (l.perm.inv i)
    forward := fun i => by rw [r.perm.backward, l.perm.forward]
    backward := fun i => by rw [l.perm.backward, r.perm.forward] }
  refine ⟨perm,fun i j => (l.coins (r.perm.inv i) j + (q - r.coins (r.perm.inv i) j)) % q,?_⟩
  intro i j
  refine ⟨Nat.mod_lt _ q_pos,?_⟩
  have eq := (l.links (r.perm.inv i) j).trans (r.links (r.perm.inv i) j).symm
  rw [r.perm.forward] at eq
  apply cipher_ext
  · exact removeMask g_order (small i j).1 (r.bounded _ _) (congrArg (fun (c : Cipher) => c.a) eq)
  · exact removeMask order (small i j).2 (r.bounded _ _) (congrArg (fun (c : Cipher) => c.b) eq)

end SafeVote.Research.ShadowFork
