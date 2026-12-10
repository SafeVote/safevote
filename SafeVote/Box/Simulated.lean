import SafeVote.Profile.Group

/-! # The simulated branch of the selection proof -/

namespace SafeVote.Box
open SafeVote.Profile

/-- The simulated commitment in `prepare` can be computed using only powers
    of the generator and election key. The identity holds for arbitrary
    responses and nonces. It says nothing about how those values are drawn. -/
theorem simulated_commitments {key : Nat} (hkey : power key q = 1)
    (nonce : Nat) (yes : Bool) (sim : Response) :
    let ct := encryption key nonce yes
    let w := (sim.v + nonce * sim.c) % q
    let delta := if yes then sim.c else ((q - 1) * sim.c) % q
    commitments g key ct.a (if yes then ct.b else mul ct.b (power g (q - 1))) sim =
      point (power g w) ++ point (mul (power key w) (power g delta)) := by
  intro ct w delta
  have right :
      power (if yes then ct.b else mul ct.b (power g (q - 1))) sim.c =
        mul (power key (nonce * sim.c)) (power g delta) := by
    have hb : ct.b = mul (power key nonce) (if yes then g else 1) := rfl
    rw [hb]
    cases yes
    · simp only [delta, Bool.false_eq_true, ↓reduceIte, mul_one (power_lt _ _)]
      rw [mul_power, power_power, power_power, ← power_order g_order]
    · simp only [delta, ↓reduceIte, mul_power, power_power]
  change point (mul (power g sim.v) (power (power g nonce) sim.c)) ++
    point (mul (power key sim.v)
      (power (if yes then ct.b else mul ct.b (power g (q - 1))) sim.c)) = _
  rw [power_power, power_add, right, ← mul_assoc, power_add,
    power_order g_order (sim.v + nonce * sim.c), power_order hkey (sim.v + nonce * sim.c)]

end SafeVote.Box
