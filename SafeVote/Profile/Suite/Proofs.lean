import SafeVote.Profile.Suite.Encryption

/-! # Proof checks over a suite: the algebra

Every proof a verifier checks is a Fiat-Shamir proof. The verifier recomputes
commitments from a challenge `c` and an answer `v`, hashes them with the
statement and compares the hash with `c`, or with a sum of challenges.

This file proves the algebraic half of soundness for those checks over any
suite that satisfies `Suite.Laws`.

* Special soundness. Two answers with different challenges that recompute to
  the same commitment bytes reveal the exponent the statement speaks of.
* The unique-challenge form. If the statement is false, at most one challenge
  can be answered for given commitment bytes. The challenge of an accepted
  proof of a false statement is therefore `forcedChallenge`, a value fixed by
  the statement and the commitments.
* Completeness. The answer an honest prover computes recomputes to the
  commitments it made.

The other half is the random-oracle argument: a hash function modelled as a
random function hits a value fixed by its own input with probability about
`1 / q` per attempt. That argument is not formalised here, and nothing in
this file is a statement about a hash function.

Every element the theorems speak of must pass the membership test of the
suite. That is what a verifier checks of every element it reads. -/

namespace SafeVote.Profile.Suite
variable {G : Type}

/-! ## Answers and commitments -/

/-- The check a verifier runs on an answer: the challenge and the answer are
    numbers below the order. -/
def validResponse (S : Suite G) (s : Response) : Bool := s.c < S.q && s.v < S.q

theorem validResponse_iff {S : Suite G} {s : Response} :
    S.validResponse s = true ↔ s.c < S.q ∧ s.v < S.q := by
  simp only [validResponse, Bool.and_eq_true, decide_eq_true_eq]

/-- The commitment bytes a verifier recomputes for a Chaum-Pedersen proof:
    `left ^ v * publicLeft ^ c` and `right ^ v * publicRight ^ c`, encoded. -/
def commitments (S : Suite G) (left right publicLeft publicRight : G) (s : Response) : Bytes :=
  S.encode (S.mul (S.power left s.v) (S.power publicLeft s.c)) ++
    S.encode (S.mul (S.power right s.v) (S.power publicRight s.c))

/-- The exponent that two answers reveal. `d` is an inverse of the difference
    of the two challenges modulo `q`. -/
def witness (S : Suite G) (s s' : Response) (d : Nat) : Nat := (s.v + S.q - s'.v) % S.q * d

/-- The statement of a Chaum-Pedersen proof: one exponent takes `left` to
    `publicLeft` and `right` to `publicRight`. -/
def SameLog (S : Suite G) (left right publicLeft publicRight : G) : Prop :=
  ∃ x, publicLeft = S.power left x ∧ publicRight = S.power right x

open Classical in
/-- The challenge of some valid answer that recomputes to the commitment bytes
    `t`, and zero if there is none. The definition mentions no hash. It
    depends only on the statement and on `t`. -/
noncomputable def forcedChallenge (S : Suite G) (left right publicLeft publicRight : G)
    (t : Bytes) : Nat :=
  if h : ∃ s : Response,
      S.validResponse s = true ∧ S.commitments left right publicLeft publicRight s = t then
    h.choose.c
  else 0

/-! ## Arithmetic of an honest answer -/

/-- The answer an honest prover computes, plus the nonce times the challenge,
    is the witness modulo `q`. -/
theorem answer_exponent {q : Nat} (hq : 0 < q) (w c n : Nat) :
    ((w + q - c * n % q) % q + n * c) % q = w % q := by
  have hr : c * n % q < q := Nat.mod_lt _ hq
  have hdiv := Nat.div_add_mod (c * n) q
  have hsum : w + q - c * n % q + c * n = w + q * (c * n / q + 1) := by
    rw [Nat.mul_add, Nat.mul_one]
    omega
  rw [Nat.mod_add_mod, Nat.mul_comm n c, hsum, Nat.add_mul_mod_self_left]

/-- The challenge that completes a simulated one to a total below `q`. -/
theorem challenge_sum {q total c : Nat} (ht : total < q) (hc : c < q) :
    ((total + q - c) % q + c) % q = total := by
  rw [Nat.mod_add_mod, show total + q - c + c = total + q by omega, Nat.add_mod_right,
    Nat.mod_eq_of_lt ht]

namespace Laws
variable {S : Suite G}

/-! ## The encoding -/

theorem commitments_size (L : S.Laws) (left right publicLeft publicRight : G) (s : Response) :
    (S.commitments left right publicLeft publicRight s).size = S.eltBytes + S.eltBytes := by
  simp only [commitments, ByteArray.size_append, L.encode_size]

theorem cipherBytes_size (L : S.Laws) (ct : Cipher G) :
    (S.cipherBytes ct).size = S.eltBytes + S.eltBytes := by
  simp only [cipherBytes, ByteArray.size_append, L.encode_size]

/-- Two encoded pairs of members agree only if the members agree. -/
theorem encode_pair_injective (L : S.Laws) {a b a' b' : G} (ha : S.member a = true)
    (hb : S.member b = true) (ha' : S.member a' = true) (hb' : S.member b' = true)
    (h : S.encode a ++ S.encode b = S.encode a' ++ S.encode b') : a = a' ∧ b = b' := by
  obtain ⟨h1, h2⟩ := append_inj h (by rw [L.encode_size, L.encode_size])
  exact ⟨L.encode_injective ha ha' h1, L.encode_injective hb hb' h2⟩

/-- The bytes of a ciphertext in the group determine it. -/
theorem cipherBytes_injective (L : S.Laws) {x y : Cipher G} (hx : S.InGroup x) (hy : S.InGroup y)
    (h : S.cipherBytes x = S.cipherBytes y) : x = y := by
  obtain ⟨ha, hb⟩ := L.encode_pair_injective hx.1 hx.2 hy.1 hy.2 h
  cases x
  cases y
  simp only [Cipher.mk.injEq]
  exact ⟨ha, hb⟩

/-! ## Two answers to one commitment -/

/-- One coordinate of special soundness. Suppose `a ^ v * y ^ c` and
    `a ^ v' * y ^ c'` are the same element. If `a` and `y` are members, both
    answers are in range and `d` inverts `c' - c` modulo `q`, then `y` is `a`
    raised to `witness`. -/
theorem extract_one (L : S.Laws) {a y : G} (ha : S.member a = true) (hy : S.member y = true)
    {s s' : Response} {d : Nat} (hs : S.validResponse s = true) (hs' : S.validResponse s' = true)
    (hd : (s'.c + S.q - s.c) % S.q * d % S.q = 1)
    (h : S.mul (S.power a s.v) (S.power y s.c) = S.mul (S.power a s'.v) (S.power y s'.c)) :
    y = S.power a (S.witness s s' d) := by
  rw [validResponse_iff] at hs hs'
  have hshift : S.power a (s.v + (S.q - s'.v)) = S.power y (s'.c + (S.q - s.c)) := by
    have h1 : S.mul (S.mul (S.power a s.v) (S.power y s.c))
          (S.mul (S.power a (S.q - s'.v)) (S.power y (S.q - s.c))) =
        S.mul (S.mul (S.power a s'.v) (S.power y s'.c))
          (S.mul (S.power a (S.q - s'.v)) (S.power y (S.q - s.c))) := by rw [h]
    rw [L.mul_mul_mul_comm (by member_of L) (by member_of L) (by member_of L) (by member_of L),
      L.mul_mul_mul_comm (a := S.power a s'.v) (by member_of L) (by member_of L)
        (by member_of L) (by member_of L),
      L.power_add ha, L.power_add hy, L.power_add ha, L.power_add hy,
      show s.c + (S.q - s.c) = S.q by omega, show s'.v + (S.q - s'.v) = S.q by omega,
      L.order ha, L.order hy, L.mul_one (by member_of L), L.one_mul (by member_of L)] at h1
    exact h1
  calc y = S.power y ((s'.c + S.q - s.c) % S.q * d) := (L.power_unit hy hd).symm
    _ = S.power (S.power y ((s'.c + S.q - s.c) % S.q)) d := (L.power_power hy _ _).symm
    _ = S.power (S.power y (s'.c + (S.q - s.c))) d := by
      rw [← L.power_order hy, show s'.c + S.q - s.c = s'.c + (S.q - s.c) by omega]
    _ = S.power (S.power a (s.v + (S.q - s'.v))) d := by rw [hshift]
    _ = S.power (S.power a ((s.v + S.q - s'.v) % S.q)) d := by
      rw [← L.power_order ha, show s.v + S.q - s'.v = s.v + (S.q - s'.v) by omega]
    _ = S.power a (S.witness s s' d) := L.power_power ha _ _

/-- Two different challenges below `q` have a difference that
    `Nat.powMod _ (q - 2) q` inverts. -/
theorem challenge_inverse (L : S.Laws) {s s' : Response} (hs : S.validResponse s = true)
    (hs' : S.validResponse s' = true) (hne : s.c ≠ s'.c) :
    (s'.c + S.q - s.c) % S.q * Nat.powMod ((s'.c + S.q - s.c) % S.q) (S.q - 2) S.q % S.q = 1 := by
  rw [validResponse_iff] at hs hs'
  obtain ⟨hpos, hlt⟩ := difference_pos L.q_pos hs.1 hs'.1 hne
  exact L.inverse _ hpos hlt

/-! ## The Chaum-Pedersen check -/

/-- Equal commitment bytes are equal commitments, because the encoding
    determines a member. -/
theorem commitments_eq (L : S.Laws) {left right publicLeft publicRight : G}
    (hl : S.member left = true) (hr : S.member right = true)
    (hpl : S.member publicLeft = true) (hpr : S.member publicRight = true) {s s' : Response}
    (h : S.commitments left right publicLeft publicRight s =
      S.commitments left right publicLeft publicRight s') :
    S.mul (S.power left s.v) (S.power publicLeft s.c) =
        S.mul (S.power left s'.v) (S.power publicLeft s'.c) ∧
      S.mul (S.power right s.v) (S.power publicRight s.c) =
        S.mul (S.power right s'.v) (S.power publicRight s'.c) :=
  L.encode_pair_injective (by member_of L) (by member_of L) (by member_of L) (by member_of L) h

/-- Special soundness of `commitments`, with the exponent written out. Two
    answers that recompute to the same commitment bytes, with a `d` that
    inverts the difference of their challenges modulo `q`, give one exponent
    for both pairs. All four elements are members. -/
theorem chaum_pedersen_extract (L : S.Laws) {left right publicLeft publicRight : G}
    (hl : S.member left = true) (hr : S.member right = true)
    (hpl : S.member publicLeft = true) (hpr : S.member publicRight = true)
    {s s' : Response} {d : Nat} (hs : S.validResponse s = true) (hs' : S.validResponse s' = true)
    (hd : (s'.c + S.q - s.c) % S.q * d % S.q = 1)
    (h : S.commitments left right publicLeft publicRight s =
      S.commitments left right publicLeft publicRight s') :
    publicLeft = S.power left (S.witness s s' d) ∧
      publicRight = S.power right (S.witness s s' d) := by
  obtain ⟨h1, h2⟩ := L.commitments_eq hl hr hpl hpr h
  exact ⟨L.extract_one hl hpl hs hs' hd h1, L.extract_one hr hpr hs hs' hd h2⟩

/-- Special soundness of `commitments`. Two valid answers with different
    challenges and the same commitment bytes imply the statement. -/
theorem chaum_pedersen_sound (L : S.Laws) {left right publicLeft publicRight : G}
    (hl : S.member left = true) (hr : S.member right = true)
    (hpl : S.member publicLeft = true) (hpr : S.member publicRight = true)
    {s s' : Response} (hs : S.validResponse s = true) (hs' : S.validResponse s' = true)
    (hne : s.c ≠ s'.c)
    (h : S.commitments left right publicLeft publicRight s =
      S.commitments left right publicLeft publicRight s') :
    S.SameLog left right publicLeft publicRight :=
  ⟨_, L.chaum_pedersen_extract hl hr hpl hpr hs hs' (L.challenge_inverse hs hs' hne) h⟩

/-- The unique-challenge form. If the statement is false, two valid answers
    that recompute to the same commitment bytes carry the same challenge. -/
theorem chaum_pedersen_unique (L : S.Laws) {left right publicLeft publicRight : G}
    (hl : S.member left = true) (hr : S.member right = true)
    (hpl : S.member publicLeft = true) (hpr : S.member publicRight = true)
    {s s' : Response} (hs : S.validResponse s = true) (hs' : S.validResponse s' = true)
    (hfalse : ¬ S.SameLog left right publicLeft publicRight)
    (h : S.commitments left right publicLeft publicRight s =
      S.commitments left right publicLeft publicRight s') : s.c = s'.c :=
  Classical.byContradiction fun hne =>
    hfalse (L.chaum_pedersen_sound hl hr hpl hpr hs hs' hne h)

/-- If the statement is false, the challenge of any valid answer is the one
    value `forcedChallenge` assigns to its commitment bytes. A verifier that
    compares the challenge with a hash of those bytes accepts only if the hash
    equals that value. -/
theorem chaum_pedersen_forced (L : S.Laws) {left right publicLeft publicRight : G}
    (hl : S.member left = true) (hr : S.member right = true)
    (hpl : S.member publicLeft = true) (hpr : S.member publicRight = true)
    {s : Response} (hs : S.validResponse s = true)
    (hfalse : ¬ S.SameLog left right publicLeft publicRight) :
    s.c = S.forcedChallenge left right publicLeft publicRight
      (S.commitments left right publicLeft publicRight s) := by
  have h : ∃ s' : Response, S.validResponse s' = true ∧
      S.commitments left right publicLeft publicRight s' =
        S.commitments left right publicLeft publicRight s := ⟨s, hs, rfl⟩
  rw [forcedChallenge, dite_eq_left h]
  exact L.chaum_pedersen_unique hl hr hpl hpr hs h.choose_spec.1 hfalse h.choose_spec.2.symm

/-- Completeness of `commitments`. Take a pair with one exponent `n`, a
    witness `w` and any challenge `c`. The answer `w - c * n` modulo `q`
    recomputes to the commitments made with `w`. -/
theorem honest_commitments (L : S.Laws) {left right : G} (hl : S.member left = true)
    (hr : S.member right = true) (n w c : Nat) :
    S.commitments left right (S.power left n) (S.power right n)
        ⟨c, (w + S.q - c * n % S.q) % S.q⟩ =
      S.encode (S.power left w) ++ S.encode (S.power right w) := by
  have hexp := answer_exponent L.q_pos w c n
  simp only [commitments]
  rw [L.power_power hl, L.power_power hr, L.power_add hl, L.power_add hr, L.power_congr hl hexp,
    L.power_congr hr hexp]

/-! ## The Schnorr check -/

/-- Special soundness of a Schnorr check, with the exponent written out. Two
    valid answers for a member `x` that recompute to the same commitment, with
    a `d` that inverts the difference of their challenges, give the exponent
    of `x` to the base `g`. -/
theorem schnorr_extract (L : S.Laws) {x : G} (hx : S.member x = true) {s s' : Response} {d : Nat}
    (hs : S.validResponse s = true) (hs' : S.validResponse s' = true)
    (hd : (s'.c + S.q - s.c) % S.q * d % S.q = 1)
    (h : S.encode (S.mul (S.power S.g s.v) (S.power x s.c)) =
      S.encode (S.mul (S.power S.g s'.v) (S.power x s'.c))) :
    x = S.power S.g (S.witness s s' d) :=
  L.extract_one L.member_g hx hs hs' hd
    (L.encode_injective (by member_of L) (by member_of L) h)

/-- Special soundness of a Schnorr check. Two valid answers for a member `x`
    with the same commitment and different challenges show that `x` is a power
    of `g`. -/
theorem schnorr_sound (L : S.Laws) {x : G} (hx : S.member x = true) {s s' : Response}
    (hs : S.validResponse s = true) (hs' : S.validResponse s' = true) (hne : s.c ≠ s'.c)
    (h : S.encode (S.mul (S.power S.g s.v) (S.power x s.c)) =
      S.encode (S.mul (S.power S.g s'.v) (S.power x s'.c))) :
    ∃ w, x = S.power S.g w :=
  ⟨_, L.schnorr_extract hx hs hs' (L.challenge_inverse hs hs' hne) h⟩

/-- The unique-challenge form of a Schnorr check. If `x` is not a power of
    `g`, two valid answers with the same commitment carry the same challenge. -/
theorem schnorr_unique (L : S.Laws) {x : G} (hx : S.member x = true) {s s' : Response}
    (hs : S.validResponse s = true) (hs' : S.validResponse s' = true)
    (hfalse : ¬ ∃ w, x = S.power S.g w)
    (h : S.encode (S.mul (S.power S.g s.v) (S.power x s.c)) =
      S.encode (S.mul (S.power S.g s'.v) (S.power x s'.c))) : s.c = s'.c :=
  Classical.byContradiction fun hne => hfalse (L.schnorr_sound hx hs hs' hne h)

/-! ## Encryptions as statements about one exponent -/

theorem lifted_zero_eq (L : S.Laws) {key : G} (hkey : S.member key = true) (r : Nat) :
    S.lifted key r 0 = ⟨S.power S.g r, S.power key r⟩ := by
  rw [lifted, L.power_zero L.member_g, L.mul_one (L.member_power hkey r)]

theorem lifted_one_eq (L : S.Laws) (key : G) (r : Nat) :
    S.lifted key r 1 = ⟨S.power S.g r, S.mul (S.power key r) S.g⟩ := by
  rw [lifted, L.power_one L.member_g]

/-- An encryption of zero is a pair with one exponent to the bases `g` and
    `key`. -/
theorem encrypts_zero_iff (L : S.Laws) {key : G} (hkey : S.member key = true) {ct : Cipher G} :
    S.Encrypts key ct 0 ↔ S.SameLog S.g key ct.a ct.b := by
  constructor
  · rintro ⟨r, rfl⟩
    rw [L.lifted_zero_eq hkey]
    exact ⟨r, rfl, rfl⟩
  · rintro ⟨r, ha, hb⟩
    refine ⟨r, ?_⟩
    rw [L.lifted_zero_eq hkey, ← ha, ← hb]

/-- Dividing the second component by `g` lowers the encrypted number by one. -/
theorem encrypts_succ_iff (L : S.Laws) {key : G} (hkey : S.member key = true) {a b : G}
    (hb : S.member b = true) (m : Nat) :
    S.Encrypts key ⟨a, b⟩ (m + 1) ↔ S.Encrypts key ⟨a, S.mul b S.gInv⟩ m := by
  constructor
  · rintro ⟨r, h⟩
    refine ⟨r, ?_⟩
    have ha : a = S.power S.g r := congrArg Cipher.a h
    have hb' : b = S.mul (S.power key r) (S.power S.g (m + 1)) := congrArg Cipher.b h
    rw [lifted, ha, hb', L.power_succ L.member_g,
      ← L.mul_assoc (by member_of L) (by member_of L) (by member_of L),
      L.mul_g_gInv (by member_of L)]
  · rintro ⟨r, h⟩
    refine ⟨r, ?_⟩
    have ha : a = S.power S.g r := congrArg Cipher.a h
    have hb' : S.mul b S.gInv = S.mul (S.power key r) (S.power S.g m) := congrArg Cipher.b h
    rw [lifted, ← ha, L.power_succ L.member_g,
      ← L.mul_assoc (by member_of L) (by member_of L) (by member_of L), ← hb',
      L.mul_gInv_mul hb]

/-- An encryption of one is a pair with one exponent to the bases `g` and
    `key` after dividing the second component by `g`. -/
theorem encrypts_one_iff (L : S.Laws) {key : G} (hkey : S.member key = true) {ct : Cipher G}
    (hb : S.member ct.b = true) :
    S.Encrypts key ct 1 ↔ S.SameLog S.g key ct.a (S.mul ct.b S.gInv) :=
  (L.encrypts_succ_iff hkey hb 0).trans (L.encrypts_zero_iff hkey)

end Laws
end SafeVote.Profile.Suite
