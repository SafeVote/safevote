import SafeVote.Box.Soundness

/-! # Completeness of the selection proof

`prepare` builds a ballot from a choice and four scalars supplied by the
host. This file proves that `bitOK` accepts every ballot `prepare` returns,
under the same pin and key, and that its ciphertext is the `encryption` of
the choice.

The key needs only a `q`-th power of one. `Inverts` is used once, to show
that `g` raised to a nonce between zero and `q` is not one, which
`Cipher.valid` checks. -/

namespace SafeVote.Box
open SafeVote.Profile

/-- The answer `prepare` computes, plus the nonce times the challenge, is the
    witness modulo `q`. -/
private theorem answer_exponent (w c n : Nat) :
    ((w + q - c * n % q) % q + n * c) % q = w % q := by
  have hr : c * n % q < q := Nat.mod_lt _ q_pos
  have hdiv := Nat.div_add_mod (c * n) q
  have hsum : w + q - c * n % q + c * n = w + q * (c * n / q + 1) := by
    rw [Nat.mul_add, Nat.mul_one]
    omega
  rw [Nat.mod_add_mod, Nat.mul_comm n c, hsum, Nat.add_mul_mod_self_left]

/-- The commitments a verifier recomputes from the answer of `prepare` are
    the ones made with the witness. -/
private theorem honest_commitments {key : Nat} (hkey : power key q = 1) (n w c : Nat) :
    commitments g key (power g n) (power key n) ⟨c, (w + q - c * n % q) % q⟩ =
      point (power g w) ++ point (power key w) := by
  have hexp := answer_exponent w c n
  simp only [commitments]
  rw [power_power, power_power, power_add, power_add, power_congr g_order hexp,
    power_congr hkey hexp]

/-- The executable encryption of "no". -/
theorem encryption_false (key nonce : Nat) :
    encryption key nonce false = ⟨power g nonce, power key nonce⟩ := by
  simp only [encryption, Bool.false_eq_true, ↓reduceIte, mul_one (power_lt _ _)]

/-- The executable encryption of "yes". -/
theorem encryption_true (key nonce : Nat) :
    encryption key nonce true = ⟨power g nonce, mul (power key nonce) g⟩ := by
  simp only [encryption, ↓reduceIte]

/-- `encryption` with a nonce between zero and `q` passes `Cipher.valid`. -/
theorem encryption_valid (hinv : Inverts) {key : Nat} (hkey : power key q = 1) {nonce : Nat}
    (h0 : 0 < nonce) (hq : nonce < q) (yes : Bool) :
    (encryption key nonce yes).valid = true := by
  have ha : power (power g nonce) q = 1 := power_order_closed g_order nonce
  have hne : power g nonce ≠ 1 := by
    intro h1
    have := log_unique hinv nonce 0 hq q_pos (h1.trans (power_zero g).symm)
    omega
  have hb : power (encryption key nonce yes).b q = 1 := by
    cases yes
    · rw [encryption_false]
      exact power_order_closed hkey nonce
    · rw [encryption_true]
      exact mul_order (power_order_closed hkey nonce) g_order
  simp only [Cipher.valid, Bool.and_eq_true, bne_iff_ne, ne_eq, member_iff]
  exact ⟨⟨hne, pos_of_order ha, power_lt _ _, ha⟩, pos_of_order hb, mul_lt _ _, hb⟩

/-- The second component of an encryption of zero is the key raised to the
    nonce. -/
private theorem encryption_no (key nonce : Nat) :
    (encryption key nonce false).b = power key nonce := by
  rw [encryption_false]

/-- The second component of an encryption of one, divided by `g`, is the key
    raised to the nonce. -/
private theorem encryption_yes (key nonce : Nat) :
    mul (encryption key nonce true).b (power g (q - 1)) = power key nonce := by
  rw [encryption_true]
  show mul (mul (power key nonce) g) (power g (q - 1)) = power key nonce
  rw [mul_assoc, mul_comm g, g_inverse, mul_one (power_lt _ _)]

/-- The challenge that completes a simulated one to the hash. -/
private theorem challenge_sum {total c : Nat} (ht : total < q) (hc : c < q) :
    ((total + q - c) % q + c) % q = total := by
  rw [Nat.mod_add_mod, show total + q - c + c = total + q by omega, Nat.add_mod_right,
    Nat.mod_eq_of_lt ht]

/-- `bitOK` accepts a ballot for an encryption of zero whose first answer is
    computed as `prepare` computes it and whose second answer is simulated. -/
private theorem accepts_zero {key : Nat} (hkey : power key q = 1) {pin : Bytes} {ct : Cipher}
    {n w : Nat} {sim : Response} (hct : ct.valid = true) (ha : ct.a = power g n)
    (hb : ct.b = power key n) (hsim : sim.valid = true) :
    let other := commitments g key ct.a (mul ct.b (power g (q - 1))) sim
    let honest := point (power g w) ++ point (power key w)
    let total := num (domain "bit" (pin ++ point key ++ ct.bytes ++ (honest ++ other))) % q
    let c := (total + q - sim.c) % q
    bitOK pin key ⟨ct, ⟨c, (w + q - c * n % q) % q⟩, sim⟩ = true := by
  intro other honest total c
  refine bitOK_iff.mpr ⟨hct, response_valid.mpr ⟨Nat.mod_lt _ q_pos, Nat.mod_lt _ q_pos⟩, hsim, ?_⟩
  have hz : zeroCommit key ⟨ct, ⟨c, (w + q - c * n % q) % q⟩, sim⟩ = honest := by
    show commitments g key ct.a ct.b ⟨c, (w + q - c * n % q) % q⟩ = honest
    rw [ha, hb]
    exact honest_commitments hkey n w c
  have hchal : bitChallenge pin key ⟨ct, ⟨c, (w + q - c * n % q) % q⟩, sim⟩ = total := by
    unfold bitChallenge
    rw [hz]
    show num (domain "bit" (pin ++ point key ++ ct.bytes ++ honest ++ other)) % q = total
    rw [ByteArray.append_assoc]
  rw [hchal]
  exact challenge_sum (Nat.mod_lt _ q_pos) (response_valid.mp hsim).1

/-- `bitOK` accepts a ballot for an encryption of one whose second answer is
    computed as `prepare` computes it and whose first answer is simulated. -/
private theorem accepts_one {key : Nat} (hkey : power key q = 1) {pin : Bytes} {ct : Cipher}
    {n w : Nat} {sim : Response} (hct : ct.valid = true) (ha : ct.a = power g n)
    (hb : mul ct.b (power g (q - 1)) = power key n) (hsim : sim.valid = true) :
    let other := commitments g key ct.a ct.b sim
    let honest := point (power g w) ++ point (power key w)
    let total := num (domain "bit" (pin ++ point key ++ ct.bytes ++ (other ++ honest))) % q
    let c := (total + q - sim.c) % q
    bitOK pin key ⟨ct, sim, ⟨c, (w + q - c * n % q) % q⟩⟩ = true := by
  intro other honest total c
  refine bitOK_iff.mpr ⟨hct, hsim, response_valid.mpr ⟨Nat.mod_lt _ q_pos, Nat.mod_lt _ q_pos⟩, ?_⟩
  have ho : oneCommit key ⟨ct, sim, ⟨c, (w + q - c * n % q) % q⟩⟩ = honest := by
    show commitments g key ct.a (mul ct.b (power g (q - 1))) ⟨c, (w + q - c * n % q) % q⟩ = honest
    rw [ha, hb]
    exact honest_commitments hkey n w c
  have hchal : bitChallenge pin key ⟨ct, sim, ⟨c, (w + q - c * n % q) % q⟩⟩ = total := by
    unfold bitChallenge
    rw [ho]
    show num (domain "bit" (pin ++ point key ++ ct.bytes ++ other ++ honest)) % q = total
    rw [ByteArray.append_assoc]
  rw [hchal, Nat.add_comm]
  exact challenge_sum (Nat.mod_lt _ q_pos) (response_valid.mp hsim).1

/-- Completeness of the selection proof. Every ballot that `prepare` returns
    carries the `encryption` of the choice under the given nonce, and `bitOK`
    accepts it under the same pin and key. The `q`-th power of the key must be
    one, which holds for the election key of an accepted configuration. -/
theorem prepare_accepted (hinv : Inverts) {key : Nat} (hkey : power key q = 1) {pin : Bytes}
    {yes : Bool} {nonce witness : Nat} {sim : Response} {b : Ballot}
    (h : prepare pin key yes nonce witness sim = .ok b) :
    b.ct = encryption key nonce yes ∧ bitOK pin key b = true := by
  cases yes
  · unfold prepare at h
    simp only [bind_ok, require_ok, pure_ok, Bool.and_eq_true, decide_eq_true_eq,
      Bool.false_eq_true, ↓reduceIte] at h
    obtain ⟨-, ⟨⟨⟨⟨hn0, hnq⟩, -⟩, -⟩, hsim⟩, rfl⟩ := h
    exact ⟨rfl, accepts_zero hkey (encryption_valid hinv hkey hn0 hnq false) rfl
      (encryption_no key nonce) hsim⟩
  · unfold prepare at h
    simp only [bind_ok, require_ok, pure_ok, Bool.and_eq_true, decide_eq_true_eq,
      ↓reduceIte] at h
    obtain ⟨-, ⟨⟨⟨⟨hn0, hnq⟩, -⟩, -⟩, hsim⟩, rfl⟩ := h
    exact ⟨rfl, accepts_one hkey (encryption_valid hinv hkey hn0 hnq true) rfl
      (encryption_yes key nonce) hsim⟩

end SafeVote.Box
