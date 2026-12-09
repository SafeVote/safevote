import SafeVote.Box.Group

/-! # Soundness of the proof checks: the algebra

Every proof in the public profile is a Fiat-Shamir proof. Its verifier
recomputes commitments from a challenge `c` and an answer `v`, hashes them
with the statement and compares the hash with `c`, or with the sum of two
challenges for the selection proof.

This file proves the algebraic half of soundness for those checks.

* Special soundness. Two answers with different challenges that recompute to
  the same commitment bytes reveal the exponent the statement speaks of.
* The unique-challenge form. If the statement is false, at most one challenge
  can be answered for given commitment bytes. An accepted proof of a false
  statement therefore has a hash equal to a value that is fixed by the
  statement and the commitments. For the selection and share proofs both are
  fields of the hash input, so that value is a function of the hash input
  (`bit_input_fixes`, `share_input_fixes`). For the contest proof the
  statement enters the hash input only through two digests.

The other half is the random-oracle argument: a hash function modelled as a
random function hits a value fixed by its own input with probability about
`1 / q` per attempt. That argument is not formalised here. Nothing in this
file is a statement about SHA-256.

The only assumption is `Inverts`. Every membership and range fact is taken
from what the executable checks: `member`, `Cipher.valid` and
`Response.valid`. -/

namespace SafeVote.Box
open SafeVote.Profile

/-! ## What the validity checks give -/

theorem member_iff {a : Nat} : member a = true ↔ 0 < a ∧ a < p ∧ power a q = 1 := by
  simp only [member, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq, and_assoc]

theorem response_valid {s : Response} : s.valid = true ↔ s.c < q ∧ s.v < q := by
  simp only [Response.valid, Bool.and_eq_true, decide_eq_true_eq]

/-- Both components are residues modulo `p` whose `q`-th power is one. -/
def InGroup (ct : Cipher) : Prop := ct.a < p ∧ power ct.a q = 1 ∧ ct.b < p ∧ power ct.b q = 1

/-- `Cipher.valid` checks that both components are residues whose `q`-th power
    is one. It also checks that the first is not one, which soundness does not
    use. -/
theorem valid_inGroup {ct : Cipher} (h : ct.valid = true) : InGroup ct := by
  simp only [Cipher.valid, Bool.and_eq_true, member_iff] at h
  exact ⟨h.1.2.2.1, h.1.2.2.2, h.2.2.1, h.2.2.2⟩

theorem times_inGroup {x y : Cipher} (hx : InGroup x) (hy : InGroup y) : InGroup (x.times y) :=
  ⟨mul_lt _ _, mul_order hx.2.1 hy.2.1, mul_lt _ _, mul_order hx.2.2.2 hy.2.2.2⟩

theorem one_inGroup : InGroup ⟨1, 1⟩ := ⟨p_gt_one, one_power q, p_gt_one, one_power q⟩

/-- The executable product of ciphertexts in the group is in the group. -/
theorem product_inGroup {cts : List Cipher} (h : ∀ ct ∈ cts, InGroup ct) :
    InGroup (product cts) := by
  unfold product
  suffices hall : ∀ acc : Cipher, InGroup acc → InGroup (cts.foldl Cipher.times acc) from
    hall _ one_inGroup
  induction cts with
  | nil => exact fun acc hacc => hacc
  | cons ct cts ih =>
    intro acc hacc
    exact ih (fun c hc => h c (List.mem_cons_of_mem _ hc)) _
      (times_inGroup hacc (h ct (List.mem_cons_self ..)))

/-! ## Two answers to one commitment -/

/-- The exponent that two answers reveal. `d` is an inverse of the difference
    of the two challenges modulo `q`. -/
def witness (s s' : Response) (d : Nat) : Nat := (s.v + q - s'.v) % q * d

/-- One coordinate of special soundness. Suppose `a ^ v * y ^ c` and
    `a ^ v' * y ^ c'` are the same residue. If the `q`-th powers of `a` and `y`
    are one, `y` is a residue, both answers are in range and `d` inverts
    `c' - c` modulo `q`, then `y` is `a` raised to `witness`. -/
theorem extract_one {a y : Nat} (ha : power a q = 1) (hy : power y q = 1) (hlt : y < p)
    {s s' : Response} {d : Nat} (hs : s.valid = true) (hs' : s'.valid = true)
    (hd : (s'.c + q - s.c) % q * d % q = 1)
    (h : mul (power a s.v) (power y s.c) = mul (power a s'.v) (power y s'.c)) :
    y = power a (witness s s' d) := by
  rw [response_valid] at hs hs'
  have hshift : power a (s.v + (q - s'.v)) = power y (s'.c + (q - s.c)) := by
    have h1 := congrArg (fun t => mul t (mul (power a (q - s'.v)) (power y (q - s.c)))) h
    rw [mul_mul_mul_comm, mul_mul_mul_comm (power a s'.v), power_add, power_add, power_add,
      power_add, show s.c + (q - s.c) = q by omega, show s'.v + (q - s'.v) = q by omega, ha, hy,
      mul_one (power_lt _ _), one_mul (power_lt _ _)] at h1
    exact h1
  calc y = power y ((s'.c + q - s.c) % q * d) := (power_unit hy hlt hd).symm
    _ = power (power y ((s'.c + q - s.c) % q)) d := (power_power _ _ _).symm
    _ = power (power y (s'.c + (q - s.c))) d := by
      rw [← power_order hy, show s'.c + q - s.c = s'.c + (q - s.c) by omega]
    _ = power (power a (s.v + (q - s'.v))) d := by rw [hshift]
    _ = power (power a ((s.v + q - s'.v) % q)) d := by
      rw [← power_order ha, show s.v + q - s'.v = s.v + (q - s'.v) by omega]
    _ = power a (witness s s' d) := power_power _ _ _

/-- Under `Inverts`, two different challenges below `q` have a difference that
    `Nat.powMod _ (q - 2) q` inverts. -/
theorem challenge_inverse (hinv : Inverts) {s s' : Response} (hs : s.valid = true)
    (hs' : s'.valid = true) (hne : s.c ≠ s'.c) :
    (s'.c + q - s.c) % q * Nat.powMod ((s'.c + q - s.c) % q) (q - 2) q % q = 1 := by
  rw [response_valid] at hs hs'
  obtain ⟨hpos, hlt⟩ := difference_pos hs.1 hs'.1 hne
  exact hinv _ hpos hlt

/-! ## The Chaum-Pedersen check -/

/-- The statement of a Chaum-Pedersen proof: one exponent takes `left` to
    `publicLeft` and `right` to `publicRight`. -/
def SameLog (left right publicLeft publicRight : Nat) : Prop :=
  ∃ x, publicLeft = power left x ∧ publicRight = power right x

/-- Equal commitment bytes are equal commitments. `commitments` encodes two
    residues with `point`, which is injective on residues. -/
theorem commitments_eq {left right publicLeft publicRight : Nat} {s s' : Response}
    (h : commitments left right publicLeft publicRight s =
      commitments left right publicLeft publicRight s') :
    mul (power left s.v) (power publicLeft s.c) = mul (power left s'.v) (power publicLeft s'.c) ∧
      mul (power right s.v) (power publicRight s.c) =
        mul (power right s'.v) (power publicRight s'.c) :=
  point_pair_injective (mul_lt _ _) (mul_lt _ _) (mul_lt _ _) (mul_lt _ _) h

/-- Special soundness of `commitments`, with the exponent written out. Two
    answers that recompute to the same commitment bytes, with a `d` that
    inverts the difference of their challenges modulo `q`, give one exponent
    for both pairs.

    The facts used about the four elements are exactly these: the `q`-th
    power of each is one, and the two public elements are residues modulo `p`.
    The two bases need no range fact. `point` is injective on residues, which
    `point_injective` proves from the size of `p`. -/
theorem chaum_pedersen_extract {left right publicLeft publicRight : Nat}
    (hl : power left q = 1) (hr : power right q = 1)
    (hpl : power publicLeft q = 1) (hpr : power publicRight q = 1)
    (hll : publicLeft < p) (hrl : publicRight < p)
    {s s' : Response} {d : Nat} (hs : s.valid = true) (hs' : s'.valid = true)
    (hd : (s'.c + q - s.c) % q * d % q = 1)
    (h : commitments left right publicLeft publicRight s =
      commitments left right publicLeft publicRight s') :
    publicLeft = power left (witness s s' d) ∧ publicRight = power right (witness s s' d) := by
  obtain ⟨h1, h2⟩ := commitments_eq h
  exact ⟨extract_one hl hpl hll hs hs' hd h1, extract_one hr hpr hrl hs hs' hd h2⟩

/-- Special soundness of `commitments`. Two valid answers with different
    challenges and the same commitment bytes imply the statement. -/
theorem chaum_pedersen_sound (hinv : Inverts) {left right publicLeft publicRight : Nat}
    (hl : power left q = 1) (hr : power right q = 1)
    (hpl : power publicLeft q = 1) (hpr : power publicRight q = 1)
    (hll : publicLeft < p) (hrl : publicRight < p)
    {s s' : Response} (hs : s.valid = true) (hs' : s'.valid = true) (hne : s.c ≠ s'.c)
    (h : commitments left right publicLeft publicRight s =
      commitments left right publicLeft publicRight s') :
    SameLog left right publicLeft publicRight :=
  ⟨_, chaum_pedersen_extract hl hr hpl hpr hll hrl hs hs' (challenge_inverse hinv hs hs' hne) h⟩

/-- The unique-challenge form. If the statement is false, two valid answers
    that recompute to the same commitment bytes carry the same challenge. -/
theorem chaum_pedersen_unique (hinv : Inverts) {left right publicLeft publicRight : Nat}
    (hl : power left q = 1) (hr : power right q = 1)
    (hpl : power publicLeft q = 1) (hpr : power publicRight q = 1)
    (hll : publicLeft < p) (hrl : publicRight < p)
    {s s' : Response} (hs : s.valid = true) (hs' : s'.valid = true)
    (hfalse : ¬ SameLog left right publicLeft publicRight)
    (h : commitments left right publicLeft publicRight s =
      commitments left right publicLeft publicRight s') : s.c = s'.c :=
  Classical.byContradiction fun hne =>
    hfalse (chaum_pedersen_sound hinv hl hr hpl hpr hll hrl hs hs' hne h)

open Classical in
/-- The challenge of some valid answer that recomputes to the commitment bytes
    `t`, and zero if there is none. The definition mentions no hash. It
    depends only on the statement and on `t`. -/
noncomputable def forcedChallenge (left right publicLeft publicRight : Nat) (t : Bytes) : Nat :=
  if h : ∃ s : Response,
      s.valid = true ∧ commitments left right publicLeft publicRight s = t then
    h.choose.c
  else 0

/-- If the statement is false, the challenge of any valid answer is the one
    value `forcedChallenge` assigns to its commitment bytes. A verifier that
    compares the challenge with a hash of those bytes accepts only if the hash
    equals that value. -/
theorem chaum_pedersen_forced (hinv : Inverts) {left right publicLeft publicRight : Nat}
    (hl : power left q = 1) (hr : power right q = 1)
    (hpl : power publicLeft q = 1) (hpr : power publicRight q = 1)
    (hll : publicLeft < p) (hrl : publicRight < p)
    {s : Response} (hs : s.valid = true)
    (hfalse : ¬ SameLog left right publicLeft publicRight) :
    s.c = forcedChallenge left right publicLeft publicRight
      (commitments left right publicLeft publicRight s) := by
  have h : ∃ s' : Response, s'.valid = true ∧
      commitments left right publicLeft publicRight s' =
        commitments left right publicLeft publicRight s := ⟨s, hs, rfl⟩
  rw [forcedChallenge, dite_eq_left h]
  exact chaum_pedersen_unique hinv hl hr hpl hpr hll hrl hs h.choose_spec.1 hfalse
    h.choose_spec.2.symm

/-! ## The knowledge proof of a guardian coefficient -/

/-- What `coefficient` checks of a guardian coefficient `x` and its proof `s`:
    `x` is a member other than one, the answer is in range and the challenge is
    the hash of the statement and the recomputed commitment. -/
structure KnowledgeProof (epoch : Bytes) (i j x : Nat) (s : Response) : Prop where
  nontrivial : x ≠ 1
  member : member x = true
  valid : s.valid = true
  challenge : s.c = num (hash "knowledge"
    (epoch ++ word i ++ word j ++ point x ++ point (mul (power g s.v) (power x s.c)))) % q

/-- Special soundness of the Schnorr check in `coefficient`, with the exponent
    written out. Two valid answers for a member `x` that recompute to the same
    commitment, with a `d` that inverts the difference of their challenges,
    give the exponent of `x` to the base `g`. -/
theorem schnorr_extract {x : Nat} (hx : member x = true) {s s' : Response} {d : Nat}
    (hs : s.valid = true) (hs' : s'.valid = true) (hd : (s'.c + q - s.c) % q * d % q = 1)
    (h : point (mul (power g s.v) (power x s.c)) = point (mul (power g s'.v) (power x s'.c))) :
    x = power g (witness s s' d) := by
  rw [member_iff] at hx
  exact extract_one g_order hx.2.2 hx.2.1 hs hs' hd (point_injective (mul_lt _ _) (mul_lt _ _) h)

/-- Special soundness of `coefficient`. Two accepted proofs for the same
    coefficient with the same commitment and different challenges show that
    the coefficient is a power of `g`. -/
theorem knowledge_sound (hinv : Inverts) {epoch epoch' : Bytes} {i j i' j' x : Nat}
    {s s' : Response} (h : KnowledgeProof epoch i j x s) (h' : KnowledgeProof epoch' i' j' x s')
    (hne : s.c ≠ s'.c)
    (hsame : point (mul (power g s.v) (power x s.c)) = point (mul (power g s'.v) (power x s'.c))) :
    ∃ w, x = power g w :=
  ⟨_, schnorr_extract h.member h.valid h'.valid (challenge_inverse hinv h.valid h'.valid hne) hsame⟩

/-- The unique-challenge form for `coefficient`. If `x` is not a power of `g`,
    two valid answers with the same commitment carry the same challenge. -/
theorem knowledge_unique (hinv : Inverts) {x : Nat} (hx : member x = true) {s s' : Response}
    (hs : s.valid = true) (hs' : s'.valid = true) (hfalse : ¬ ∃ w, x = power g w)
    (hsame : point (mul (power g s.v) (power x s.c)) = point (mul (power g s'.v) (power x s'.c))) :
    s.c = s'.c :=
  Classical.byContradiction fun hne =>
    hfalse ⟨_, schnorr_extract hx hs hs' (challenge_inverse hinv hs hs' hne) hsame⟩

/-! ## Encryptions of zero and of one -/

/-- `ct` is a lifted encryption of the number `m` under `key`, for some nonce. -/
def Encrypts (key : Nat) (ct : Cipher) (m : Nat) : Prop := ∃ r, ct = lifted key r m

/-- `ct` is a lifted encryption of zero or of one under `key`. This is the
    statement of the selection proof. -/
def EncryptsBit (key : Nat) (ct : Cipher) : Prop := Encrypts key ct 0 ∨ Encrypts key ct 1

theorem g_inverse : mul (power g (q - 1)) g = 1 := by
  rw [power_succ, Nat.sub_add_cancel q_pos, g_order]

theorem lifted_zero_eq (key r : Nat) : lifted key r 0 = ⟨power g r, power key r⟩ := by
  rw [lifted, power_zero, mul_one (power_lt _ _)]

theorem lifted_one_eq (key r : Nat) : lifted key r 1 = ⟨power g r, mul (power key r) g⟩ := by
  rw [lifted, power_one g_lt]

/-- An encryption of zero is a pair with one exponent to the bases `g` and
    `key`. This is the statement of the first branch of the selection proof. -/
theorem encrypts_zero_iff {key : Nat} {ct : Cipher} :
    Encrypts key ct 0 ↔ SameLog g key ct.a ct.b := by
  constructor
  · rintro ⟨r, rfl⟩
    rw [lifted_zero_eq]
    exact ⟨r, rfl, rfl⟩
  · rintro ⟨r, ha, hb⟩
    refine ⟨r, ?_⟩
    rw [lifted_zero_eq, ← ha, ← hb]

/-- An encryption of one is such a pair after dividing the second component by
    `g`. This is the statement of the second branch of the selection proof and
    of the contest proof. -/
theorem encrypts_one_iff {key : Nat} {ct : Cipher} (hb : ct.b < p) :
    Encrypts key ct 1 ↔ SameLog g key ct.a (mul ct.b (power g (q - 1))) := by
  constructor
  · rintro ⟨r, rfl⟩
    rw [lifted_one_eq]
    refine ⟨r, rfl, ?_⟩
    show mul (mul (power key r) g) (power g (q - 1)) = power key r
    rw [mul_assoc, mul_comm g, g_inverse, mul_one (power_lt _ _)]
  · rintro ⟨r, ha, hr⟩
    refine ⟨r, ?_⟩
    rw [lifted_one_eq, ← ha, ← hr, mul_assoc, g_inverse, mul_one hb]

/-! ## The selection proof -/

/-- The commitment bytes `bitOK` recomputes for the branch "encrypts zero". -/
def zeroCommit (key : Nat) (b : Ballot) : Bytes := commitments g key b.ct.a b.ct.b b.zero

/-- The commitment bytes `bitOK` recomputes for the branch "encrypts one". -/
def oneCommit (key : Nat) (b : Ballot) : Bytes :=
  commitments g key b.ct.a (mul b.ct.b (power g (q - 1))) b.one

/-- The challenge `bitOK` derives: the hash of the pin, the key, the ciphertext
    and both recomputed commitments, reduced modulo `q`. -/
def bitChallenge (pin : Bytes) (key : Nat) (b : Ballot) : Nat :=
  num (domain "bit" (pin ++ point key ++ b.ct.bytes ++ zeroCommit key b ++ oneCommit key b)) % q

/-- `bitOK` accepts exactly when the ciphertext and both answers are valid and
    the two challenges sum to the derived challenge modulo `q`. -/
theorem bitOK_iff {pin : Bytes} {key : Nat} {b : Ballot} :
    bitOK pin key b = true ↔ b.ct.valid = true ∧ b.zero.valid = true ∧ b.one.valid = true ∧
      (b.zero.c + b.one.c) % q = bitChallenge pin key b := by
  unfold bitOK
  by_cases h : (b.ct.valid && b.zero.valid && b.one.valid) = true
  · rw [ite_eq_left h]
    simp only [Bool.and_eq_true] at h
    simp only [Id.run, pure, beq_iff_eq, h, true_and]
    rfl
  · rw [ite_eq_right h]
    simp only [Bool.and_eq_true, not_and] at h
    simp only [Id.run, pure, Bool.false_eq_true, false_iff, not_and]
    exact fun h1 h2 h3 => absurd h3 (h ⟨h1, h2⟩)

/-- Two openings of the same pair of commitments for one valid ciphertext
    carry the same two challenges, or the ciphertext encrypts zero or one.
    This is special soundness and the unique-challenge form in one statement.
    `key` needs only a `q`-th power of one. -/
theorem bit_openings (hinv : Inverts) {key : Nat} (hkey : power key q = 1) {b b' : Ballot}
    (hct : b.ct.valid = true) (hsame : b'.ct = b.ct)
    (hz : b.zero.valid = true) (ho : b.one.valid = true)
    (hz' : b'.zero.valid = true) (ho' : b'.one.valid = true)
    (hzero : zeroCommit key b' = zeroCommit key b) (hone : oneCommit key b' = oneCommit key b) :
    (b'.zero.c = b.zero.c ∧ b'.one.c = b.one.c) ∨ EncryptsBit key b.ct := by
  obtain ⟨hal, ha, hbl, hb⟩ := valid_inGroup hct
  unfold zeroCommit at hzero
  unfold oneCommit at hone
  rw [hsame] at hzero hone
  have hshift : power (mul b.ct.b (power g (q - 1))) q = 1 :=
    mul_order hb (power_order_closed g_order _)
  by_cases h0 : b'.zero.c = b.zero.c
  · by_cases h1 : b'.one.c = b.one.c
    · exact .inl ⟨h0, h1⟩
    · exact .inr (.inr ((encrypts_one_iff hbl).mpr
        (chaum_pedersen_sound hinv g_order hkey ha hshift hal (mul_lt _ _) ho' ho h1 hone)))
  · exact .inr (.inl (encrypts_zero_iff.mpr
      (chaum_pedersen_sound hinv g_order hkey ha hb hal hbl hz' hz h0 hzero)))

/-- Special soundness of `bitOK`. Two accepted ballots with the same
    ciphertext and the same recomputed commitments that split the challenge
    differently show that the ciphertext encrypts zero or one. -/
theorem bitOK_sound (hinv : Inverts) {key : Nat} (hkey : power key q = 1) {pin pin' : Bytes}
    {b b' : Ballot} (h : bitOK pin key b = true) (h' : bitOK pin' key b' = true)
    (hsame : b'.ct = b.ct) (hzero : zeroCommit key b' = zeroCommit key b)
    (hone : oneCommit key b' = oneCommit key b)
    (hsplit : b'.zero.c ≠ b.zero.c ∨ b'.one.c ≠ b.one.c) : EncryptsBit key b.ct := by
  obtain ⟨hct, hz, ho, -⟩ := bitOK_iff.mp h
  obtain ⟨-, hz', ho', -⟩ := bitOK_iff.mp h'
  rcases bit_openings hinv hkey hct hsame hz ho hz' ho' hzero hone with ⟨h0, h1⟩ | henc
  · rcases hsplit with hne | hne
    · exact absurd h0 hne
    · exact absurd h1 hne
  · exact henc

/-- The challenge sum that the commitment bytes `zero` and `one` force for a
    ciphertext that encrypts neither zero nor one. The definition mentions no
    hash. -/
noncomputable def forcedBit (key : Nat) (ct : Cipher) (zero one : Bytes) : Nat :=
  (forcedChallenge g key ct.a ct.b zero +
    forcedChallenge g key ct.a (mul ct.b (power g (q - 1))) one) % q

/-- The unique-challenge form of `bitOK`. If an accepted ballot's ciphertext
    encrypts neither zero nor one, the hash `bitOK` computed equals
    `forcedBit`, a value fixed by the key, the ciphertext and the two
    commitments. All four are part of the hash input.

    That a hash equals a value fixed by its own input with probability about
    `1 / q` is the random-oracle argument. It is not formalised. -/
theorem bitOK_forced (hinv : Inverts) {key : Nat} (hkey : power key q = 1) {pin : Bytes}
    {b : Ballot} (h : bitOK pin key b = true) (hfalse : ¬ EncryptsBit key b.ct) :
    bitChallenge pin key b = forcedBit key b.ct (zeroCommit key b) (oneCommit key b) := by
  obtain ⟨hct, hz, ho, hsum⟩ := bitOK_iff.mp h
  obtain ⟨hal, ha, hbl, hb⟩ := valid_inGroup hct
  have hshift : power (mul b.ct.b (power g (q - 1))) q = 1 :=
    mul_order hb (power_order_closed g_order _)
  have h0 : ¬ SameLog g key b.ct.a b.ct.b := fun hs => hfalse (.inl (encrypts_zero_iff.mpr hs))
  have h1 : ¬ SameLog g key b.ct.a (mul b.ct.b (power g (q - 1))) :=
    fun hs => hfalse (.inr ((encrypts_one_iff hbl).mpr hs))
  rw [← hsum, forcedBit, zeroCommit, oneCommit,
    ← chaum_pedersen_forced hinv g_order hkey ha hb hal hbl hz h0,
    ← chaum_pedersen_forced hinv g_order hkey ha hshift hal (mul_lt _ _) ho h1]

/-! ## The contest proof -/

/-- What `checkContest` checks of a contest proof `s` for the selections
    `votes`: the answer is in range and the challenge is the hash of
    `statement` and the commitment recomputed for "the product of the
    selections encrypts one". `checkContest` uses the scope followed by the
    digest of the encoded selections as `statement`. -/
structure ContestProof (key : Nat) (statement : Bytes) (votes : List Cipher) (s : Response) :
    Prop where
  valid : s.valid = true
  challenge : s.c = num (hash "one" (statement ++
    commitments g key (product votes).a (mul (product votes).b (power g (q - 1))) s)) % q

/-- Special soundness of the contest proof. Two accepted proofs for the same
    selections with the same recomputed commitments and different challenges
    show that the product of the selections encrypts one. -/
theorem contest_sound (hinv : Inverts) {key : Nat} (hkey : power key q = 1)
    {votes : List Cipher} (hvotes : ∀ ct ∈ votes, ct.valid = true) {statement statement' : Bytes}
    {s s' : Response} (h : ContestProof key statement votes s)
    (h' : ContestProof key statement' votes s') (hne : s.c ≠ s'.c)
    (hsame : commitments g key (product votes).a (mul (product votes).b (power g (q - 1))) s =
      commitments g key (product votes).a (mul (product votes).b (power g (q - 1))) s') :
    Encrypts key (product votes) 1 := by
  obtain ⟨hal, ha, hbl, hb⟩ := product_inGroup (fun ct hct => valid_inGroup (hvotes ct hct))
  exact (encrypts_one_iff hbl).mpr (chaum_pedersen_sound hinv g_order hkey ha
    (mul_order hb (power_order_closed g_order _)) hal (mul_lt _ _) h.valid h'.valid hne hsame)

/-- The unique-challenge form of the contest proof. If the product of the
    selections does not encrypt one, the hash an accepted contest proof was
    compared with equals `forcedChallenge`, a value fixed by the key, the
    product and the commitment. The commitment is part of the hash input. The
    key and the product enter it through the pin and the digest of the encoded
    selections that `checkContest` places in `statement`. -/
theorem contest_forced (hinv : Inverts) {key : Nat} (hkey : power key q = 1)
    {votes : List Cipher} (hvotes : ∀ ct ∈ votes, ct.valid = true) {statement : Bytes}
    {s : Response} (h : ContestProof key statement votes s)
    (hfalse : ¬ Encrypts key (product votes) 1) :
    num (hash "one" (statement ++
      commitments g key (product votes).a (mul (product votes).b (power g (q - 1))) s)) % q =
      forcedChallenge g key (product votes).a (mul (product votes).b (power g (q - 1)))
        (commitments g key (product votes).a (mul (product votes).b (power g (q - 1))) s) := by
  obtain ⟨hal, ha, hbl, hb⟩ := product_inGroup (fun ct hct => valid_inGroup (hvotes ct hct))
  rw [← h.challenge]
  exact chaum_pedersen_forced hinv g_order hkey ha (mul_order hb (power_order_closed g_order _))
    hal (mul_lt _ _) h.valid (fun hs => hfalse ((encrypts_one_iff hbl).mpr hs))

/-! ## The share proof -/

/-- The `q`-th power of a guardian's public share key is one when that holds
    for the election key and the slope. -/
theorem shareKey_order {e : Election} (hkey : power e.key q = 1) (hslope : power e.slope q = 1)
    (i : Nat) : power (e.shareKey i) q = 1 :=
  mul_order hkey (power_order_closed hslope i)

theorem shareKey_lt (e : Election) (i : Nat) : e.shareKey i < p := mul_lt _ _

/-- What `partialProof` checks of guardian `i`'s factor `d` for column `j`
    with ciphertext `ct`: `d` is a member, the answer is in range and the
    challenge is the hash of the close, both indices, the share key, the
    ciphertext, the factor and the recomputed commitment. -/
structure ShareProof (e : Election) (close : Bytes) (i j : Nat) (ct : Cipher) (d : Nat)
    (s : Response) : Prop where
  member : member d = true
  valid : s.valid = true
  challenge : s.c = num (hash "share" (close ++ word i ++ word j ++ point (e.shareKey i) ++
    ct.bytes ++ point d ++ commitments g ct.a (e.shareKey i) d s)) % q

/-- The statement of the share proof: the factor is the ciphertext's first
    component raised to the exponent of guardian `i`'s public share key. -/
def HonestShare (e : Election) (i : Nat) (ct : Cipher) (d : Nat) : Prop :=
  SameLog g ct.a (e.shareKey i) d

/-- Special soundness of the share proof. Two accepted proofs for the same
    factor with the same recomputed commitments and different challenges show
    that the factor is honest. -/
theorem share_sound (hinv : Inverts) {e : Election} (hkey : power e.key q = 1)
    (hslope : power e.slope q = 1) {close close' : Bytes} {i j j' : Nat} {ct : Cipher}
    (hct : power ct.a q = 1) {d : Nat} {s s' : Response} (h : ShareProof e close i j ct d s)
    (h' : ShareProof e close' i j' ct d s') (hne : s.c ≠ s'.c)
    (hsame : commitments g ct.a (e.shareKey i) d s = commitments g ct.a (e.shareKey i) d s') :
    HonestShare e i ct d := by
  obtain ⟨-, hdl, hd⟩ := member_iff.mp h.member
  exact chaum_pedersen_sound hinv g_order hct (shareKey_order hkey hslope i) hd (shareKey_lt e i)
    hdl h.valid h'.valid hne hsame

/-- The unique-challenge form of the share proof. If the factor is not honest,
    the hash an accepted share proof was compared with equals
    `forcedChallenge`, a value fixed by the ciphertext, the share key, the
    factor and the commitment. All four are part of the hash input. -/
theorem share_forced (hinv : Inverts) {e : Election} (hkey : power e.key q = 1)
    (hslope : power e.slope q = 1) {close : Bytes} {i j : Nat} {ct : Cipher}
    (hct : power ct.a q = 1) {d : Nat} {s : Response} (h : ShareProof e close i j ct d s)
    (hfalse : ¬ HonestShare e i ct d) :
    num (hash "share" (close ++ word i ++ word j ++ point (e.shareKey i) ++ ct.bytes ++ point d ++
      commitments g ct.a (e.shareKey i) d s)) % q =
      forcedChallenge g ct.a (e.shareKey i) d (commitments g ct.a (e.shareKey i) d s) := by
  obtain ⟨-, hdl, hd⟩ := member_iff.mp h.member
  rw [← h.challenge]
  exact chaum_pedersen_forced hinv g_order hct (shareKey_order hkey hslope i) hd (shareKey_lt e i)
    hdl h.valid hfalse

/-! ## The forced values are functions of the hash inputs

`bitOK_forced` and `share_forced` compare a hash with a value computed from
the statement and the commitments. The two theorems below show that the hash
input determines both, so the forced value is a function of the hash input.

No such theorem is stated for the contest proof. Its hash input holds the
commitment, but not the key and not the product of the selections. Those are
bound to it through two digests: the pin at the start of the scope, and the
digest of the encoded selections. -/

private theorem append_inj_right {a₁ a₂ b₁ b₂ : Bytes} (h : a₁ ++ b₁ = a₂ ++ b₂)
    (hsize : b₁.size = b₂.size) : a₁ = a₂ ∧ b₁ = b₂ := by
  have hs := congrArg ByteArray.size h
  simp only [ByteArray.size_append] at hs
  exact append_inj h (by omega)

private theorem commitments_size (left right publicLeft publicRight : Nat) (s : Response) :
    (commitments left right publicLeft publicRight s).size = 1024 := by
  simp only [commitments, ByteArray.size_append, point_size]

private theorem bytes_size (ct : Cipher) : ct.bytes.size = 1024 := by
  simp only [Cipher.bytes, ByteArray.size_append, point_size]

private theorem bytes_injective {x y : Cipher} (hx : InGroup x) (hy : InGroup y)
    (h : x.bytes = y.bytes) : x = y := by
  obtain ⟨ha, hb⟩ := point_pair_injective hx.1 hx.2.2.1 hy.1 hy.2.2.1 h
  cases x
  cases y
  simp only [Cipher.mk.injEq]
  exact ⟨ha, hb⟩

/-- Two selection proofs whose hash inputs are the same bytes have the same
    pin, key, ciphertext and commitments. The pin may have any length, because
    the four fields after it have fixed widths. The value `forcedBit` of
    `bitOK_forced` is therefore a function of the hash input. -/
theorem bit_input_fixes {pin pin' : Bytes} {key key' : Nat} {b b' : Ballot} (hkey : key < p)
    (hkey' : key' < p) (hct : b.ct.valid = true) (hct' : b'.ct.valid = true)
    (h : pin ++ point key ++ b.ct.bytes ++ zeroCommit key b ++ oneCommit key b =
      pin' ++ point key' ++ b'.ct.bytes ++ zeroCommit key' b' ++ oneCommit key' b') :
    pin = pin' ∧ key = key' ∧ b.ct = b'.ct ∧ zeroCommit key b = zeroCommit key' b' ∧
      oneCommit key b = oneCommit key' b' := by
  obtain ⟨h1, hone⟩ := append_inj_right h
    ((commitments_size ..).trans (commitments_size ..).symm)
  obtain ⟨h2, hzero⟩ := append_inj_right h1
    ((commitments_size ..).trans (commitments_size ..).symm)
  obtain ⟨h3, hbytes⟩ := append_inj_right h2 ((bytes_size _).trans (bytes_size _).symm)
  obtain ⟨hpin, hk⟩ := append_inj_right h3 ((point_size _).trans (point_size _).symm)
  exact ⟨hpin, point_injective hkey hkey' hk,
    bytes_injective (valid_inGroup hct) (valid_inGroup hct') hbytes, hzero, hone⟩

/-- Two share proofs whose hash inputs are the same bytes have the same share
    key, ciphertext, factor and commitments. The value `forcedChallenge` of
    `share_forced` is therefore a function of the hash input. -/
theorem share_input_fixes {e e' : Election} {close close' : Bytes} {i i' j j' : Nat}
    {ct ct' : Cipher} {d d' : Nat} {s s' : Response} (hct : InGroup ct) (hct' : InGroup ct')
    (hd : d < p) (hd' : d' < p)
    (h : close ++ word i ++ word j ++ point (e.shareKey i) ++ ct.bytes ++ point d ++
        commitments g ct.a (e.shareKey i) d s =
      close' ++ word i' ++ word j' ++ point (e'.shareKey i') ++ ct'.bytes ++ point d' ++
        commitments g ct'.a (e'.shareKey i') d' s') :
    e.shareKey i = e'.shareKey i' ∧ ct = ct' ∧ d = d' ∧
      commitments g ct.a (e.shareKey i) d s = commitments g ct'.a (e'.shareKey i') d' s' := by
  obtain ⟨h1, ht⟩ := append_inj_right h ((commitments_size ..).trans (commitments_size ..).symm)
  obtain ⟨h2, hfactor⟩ := append_inj_right h1 ((point_size _).trans (point_size _).symm)
  obtain ⟨h3, hbytes⟩ := append_inj_right h2 ((bytes_size _).trans (bytes_size _).symm)
  obtain ⟨-, hk⟩ := append_inj_right h3 ((point_size _).trans (point_size _).symm)
  exact ⟨point_injective (shareKey_lt e i) (shareKey_lt e' i') hk,
    bytes_injective hct hct' hbytes, point_injective hd hd' hfactor, ht⟩

end SafeVote.Box
