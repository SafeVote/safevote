import SafeVote.Box.Arithmetic
import SafeVote.Box.Framing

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

The algebra is proven once for every suite in `Profile/Suite/Proofs.lean`.
The theorems here are that algebra for the suite `int4096`, written with the
executable definitions of this profile, and its use for the four proofs of the
box. The words `InGroup`, `SameLog`, `Encrypts`, `witness` and
`forcedChallenge` are the notions of the suite at `int4096`.

The selection proof is the limit proof of `Profile/Suite/Limit.lean` with
limit one: `bitOK` runs the same check on two answers (`bitOK_limit`), its
commitments are the branch commitments (`bit_commits`) and `forcedBit` is the
forced value for two branches (`forcedBit_eq`). Its hash input is the one of
this format, which has no field for the limit.

The other half is the random-oracle argument: a hash function modelled as a
random function hits a value fixed by its own input with probability about
`1 / q` per attempt. That argument is not formalised here. Nothing in this
file is a statement about SHA-256.

No assumption about the group is left. `int4096_laws` proves the laws of the
suite from `Profile/Parameters.lean`, among them that `q` is prime. Every
element a theorem speaks of must pass `member`, and every membership and range
fact is taken from what the executable checks: `member`, `Cipher.valid` and
`Response.valid`. -/

namespace SafeVote.Box
open SafeVote.Profile

/-! ## What the validity checks give -/

theorem response_valid {s : Response} : s.valid = true ↔ s.c < q ∧ s.v < q := by
  simp only [Response.valid, Bool.and_eq_true, decide_eq_true_eq]

/-- Both components pass `member`: they are nonzero residues modulo `p` whose
    `q`-th power is one. -/
abbrev InGroup (ct : Cipher) : Prop := int4096.InGroup ct

/-- `Cipher.valid` checks that both components pass `member`. It also checks
    that the first is not one, which soundness does not use. -/
theorem valid_inGroup {ct : Cipher} (h : ct.valid = true) : InGroup ct := by
  simp only [Cipher.valid, Bool.and_eq_true] at h
  exact ⟨h.1.2, h.2⟩

theorem times_inGroup {x y : Cipher} (hx : InGroup x) (hy : InGroup y) : InGroup (x.times y) :=
  int4096_laws.times_inGroup hx hy

theorem one_inGroup : InGroup ⟨1, 1⟩ := int4096_laws.one_inGroup

/-- The executable product of ciphertexts in the group is in the group. -/
theorem product_inGroup {cts : List Cipher} (h : ∀ ct ∈ cts, InGroup ct) :
    InGroup (product cts) :=
  int4096_laws.product_inGroup h

/-! ## The Chaum-Pedersen check -/

/-- The exponent that two answers reveal. `d` is an inverse of the difference
    of the two challenges modulo `q`. -/
abbrev witness (s s' : Response) (d : Nat) : Nat := int4096.witness s s' d

/-- The statement of a Chaum-Pedersen proof: one exponent takes `left` to
    `publicLeft` and `right` to `publicRight`. -/
abbrev SameLog (left right publicLeft publicRight : Nat) : Prop :=
  int4096.SameLog left right publicLeft publicRight

/-- Special soundness of `commitments`, with the exponent written out. Two
    answers that recompute to the same commitment bytes, with a `d` that
    inverts the difference of their challenges modulo `q`, give one exponent
    for both pairs. All four elements pass `member`. -/
theorem chaum_pedersen_extract {left right publicLeft publicRight : Nat}
    (hl : member left = true) (hr : member right = true)
    (hpl : member publicLeft = true) (hpr : member publicRight = true)
    {s s' : Response} {d : Nat} (hs : s.valid = true) (hs' : s'.valid = true)
    (hd : (s'.c + q - s.c) % q * d % q = 1)
    (h : commitments left right publicLeft publicRight s =
      commitments left right publicLeft publicRight s') :
    publicLeft = power left (witness s s' d) ∧ publicRight = power right (witness s s' d) :=
  int4096_laws.chaum_pedersen_extract hl hr hpl hpr hs hs' hd h

/-- Special soundness of `commitments`. Two valid answers with different
    challenges and the same commitment bytes imply the statement. -/
theorem chaum_pedersen_sound {left right publicLeft publicRight : Nat}
    (hl : member left = true) (hr : member right = true)
    (hpl : member publicLeft = true) (hpr : member publicRight = true)
    {s s' : Response} (hs : s.valid = true) (hs' : s'.valid = true) (hne : s.c ≠ s'.c)
    (h : commitments left right publicLeft publicRight s =
      commitments left right publicLeft publicRight s') :
    SameLog left right publicLeft publicRight :=
  int4096_laws.chaum_pedersen_sound hl hr hpl hpr hs hs' hne h

/-- The unique-challenge form. If the statement is false, two valid answers
    that recompute to the same commitment bytes carry the same challenge. -/
theorem chaum_pedersen_unique {left right publicLeft publicRight : Nat}
    (hl : member left = true) (hr : member right = true)
    (hpl : member publicLeft = true) (hpr : member publicRight = true)
    {s s' : Response} (hs : s.valid = true) (hs' : s'.valid = true)
    (hfalse : ¬ SameLog left right publicLeft publicRight)
    (h : commitments left right publicLeft publicRight s =
      commitments left right publicLeft publicRight s') : s.c = s'.c :=
  int4096_laws.chaum_pedersen_unique hl hr hpl hpr hs hs' hfalse h

/-- The challenge of some valid answer that recomputes to the commitment bytes
    `t`, and zero if there is none. The definition mentions no hash. It
    depends only on the statement and on `t`. -/
noncomputable abbrev forcedChallenge (left right publicLeft publicRight : Nat) (t : Bytes) : Nat :=
  int4096.forcedChallenge left right publicLeft publicRight t

/-- If the statement is false, the challenge of any valid answer is the one
    value `forcedChallenge` assigns to its commitment bytes. A verifier that
    compares the challenge with a hash of those bytes accepts only if the hash
    equals that value. -/
theorem chaum_pedersen_forced {left right publicLeft publicRight : Nat}
    (hl : member left = true) (hr : member right = true)
    (hpl : member publicLeft = true) (hpr : member publicRight = true)
    {s : Response} (hs : s.valid = true)
    (hfalse : ¬ SameLog left right publicLeft publicRight) :
    s.c = forcedChallenge left right publicLeft publicRight
      (commitments left right publicLeft publicRight s) :=
  int4096_laws.chaum_pedersen_forced hl hr hpl hpr hs hfalse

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
    x = power g (witness s s' d) :=
  int4096_laws.schnorr_extract hx hs hs' hd h

/-- Special soundness of `coefficient`. Two accepted proofs for the same
    coefficient with the same commitment and different challenges show that
    the coefficient is a power of `g`. -/
theorem knowledge_sound {epoch epoch' : Bytes} {i j i' j' x : Nat}
    {s s' : Response} (h : KnowledgeProof epoch i j x s) (h' : KnowledgeProof epoch' i' j' x s')
    (hne : s.c ≠ s'.c)
    (hsame : point (mul (power g s.v) (power x s.c)) = point (mul (power g s'.v) (power x s'.c))) :
    ∃ w, x = power g w :=
  int4096_laws.schnorr_sound h.member h.valid h'.valid hne hsame

/-- The unique-challenge form for `coefficient`. If `x` is not a power of `g`,
    two valid answers with the same commitment carry the same challenge. -/
theorem knowledge_unique {x : Nat} (hx : member x = true) {s s' : Response}
    (hs : s.valid = true) (hs' : s'.valid = true) (hfalse : ¬ ∃ w, x = power g w)
    (hsame : point (mul (power g s.v) (power x s.c)) = point (mul (power g s'.v) (power x s'.c))) :
    s.c = s'.c :=
  int4096_laws.schnorr_unique hx hs hs' hfalse hsame

/-! ## Encryptions of zero and of one -/

/-- `ct` is a lifted encryption of the number `m` under `key`, for some nonce. -/
abbrev Encrypts (key : Nat) (ct : Cipher) (m : Nat) : Prop := int4096.Encrypts key ct m

/-- `ct` is a lifted encryption of zero or of one under `key`. This is the
    statement of the selection proof. -/
abbrev EncryptsBit (key : Nat) (ct : Cipher) : Prop := int4096.EncryptsBit key ct

/-- An encryption of zero is a pair with one exponent to the bases `g` and
    `key`. This is the statement of the first branch of the selection proof. -/
theorem encrypts_zero_iff {key : Nat} (hkey : member key = true) {ct : Cipher} :
    Encrypts key ct 0 ↔ SameLog g key ct.a ct.b :=
  int4096_laws.encrypts_zero_iff hkey

/-- An encryption of one is such a pair after dividing the second component by
    `g`. This is the statement of the second branch of the selection proof and
    of the contest proof. -/
theorem encrypts_one_iff {key : Nat} (hkey : member key = true) {ct : Cipher}
    (hb : member ct.b = true) :
    Encrypts key ct 1 ↔ SameLog g key ct.a (mul ct.b (power g (q - 1))) :=
  int4096_laws.encrypts_one_iff hkey hb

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
  unfold bitOK bitOKWith bitOKUsing
  by_cases h : (b.ct.valid && b.zero.valid && b.one.valid) = true
  · rw [ite_eq_left h]
    simp only [Bool.and_eq_true] at h
    simp only [Id.run, pure, beq_iff_eq, h, true_and]
    rfl
  · rw [ite_eq_right h]
    simp only [Bool.and_eq_true, not_and] at h
    simp only [Id.run, pure, Bool.false_eq_true, false_iff, not_and]
    exact fun h1 h2 h3 => absurd h3 (h ⟨h1, h2⟩)

/-- The second component of a ciphertext in the group, divided by `g`, is a
    member. -/
theorem shifted_member {ct : Cipher} (h : InGroup ct) :
    member (mul ct.b (power g (q - 1))) = true :=
  member_mul h.2 (member_power g_member (q - 1))

/-- Two valid answers are the valid answers of a limit proof with two
    branches. -/
private theorem answers_valid {x y : Response} (hx : x.valid = true) (hy : y.valid = true) :
    ∀ s ∈ [x, y], int4096.validResponse s = true := by
  intro s hs
  simp only [List.mem_cons, List.not_mem_nil, or_false] at hs
  rcases hs with rfl | rfl
  · exact hx
  · exact hy

/-- `bitOK` is the limit check with limit one. It accepts exactly when the
    ciphertext is valid and the two answers pass `answersOK`, the check of a
    limit proof, for the limit one and the challenge of this format. -/
theorem bitOK_limit {pin : Bytes} {key : Nat} {b : Ballot} :
    bitOK pin key b = true ↔
      b.ct.valid = true ∧
        int4096.answersOK 1 [b.zero, b.one] (bitChallenge pin key b) = true := by
  rw [bitOK_iff, Suite.answersOK_iff]
  constructor
  · rintro ⟨hct, hz, ho, hsum⟩
    refine ⟨hct, one_lt_q, rfl, answers_valid hz ho, ?_⟩
    simp only [List.map_cons, List.map_nil, List.sum_cons, List.sum_nil, Nat.add_zero]
    exact hsum
  · rintro ⟨hct, -, -, hvalid, hsum⟩
    simp only [List.map_cons, List.map_nil, List.sum_cons, List.sum_nil, Nat.add_zero] at hsum
    exact ⟨hct, hvalid b.zero (List.mem_cons_self ..),
      hvalid b.one (List.mem_cons_of_mem _ (List.mem_cons_self ..)), hsum⟩

/-- The selection proof is a limit proof with two branches. The commitments
    `bitOK` recomputes are the branch commitments of the suite for the two
    answers of the ballot. -/
theorem bit_commits (key : Nat) (b : Ballot) :
    int4096.branchCommits key b.ct.a b.ct.b [b.zero, b.one] =
      [zeroCommit key b, oneCommit key b] := by
  simp only [Suite.branchCommits]
  rfl

/-- Two openings of the same pair of commitments for one valid ciphertext
    carry the same two challenges, or the ciphertext encrypts zero or one.
    This is special soundness and the unique-challenge form in one statement.
    It is `Suite.Laws.limit_openings` for two branches. -/
theorem bit_openings {key : Nat} (hkey : member key = true) {b b' : Ballot}
    (hct : b.ct.valid = true) (hsame : b'.ct = b.ct)
    (hz : b.zero.valid = true) (ho : b.one.valid = true)
    (hz' : b'.zero.valid = true) (ho' : b'.one.valid = true)
    (hzero : zeroCommit key b' = zeroCommit key b) (hone : oneCommit key b' = oneCommit key b) :
    (b'.zero.c = b.zero.c ∧ b'.one.c = b.one.c) ∨ EncryptsBit key b.ct := by
  have hin := valid_inGroup hct
  have hcommits : int4096.branchCommits key b.ct.a b.ct.b [b'.zero, b'.one] =
      int4096.branchCommits key b.ct.a b.ct.b [b.zero, b.one] := by
    have h' := bit_commits key b'
    rw [hsame] at h'
    rw [h', bit_commits, hzero, hone]
  rcases int4096_laws.limit_openings hkey hin.1 hin.2 (answers_valid hz ho)
      (answers_valid hz' ho') hcommits with h | ⟨j, hj, henc⟩
  · simp only [List.map_cons, List.map_nil, List.cons.injEq, and_true] at h
    exact .inl h
  · simp only [List.length_cons, List.length_nil] at hj
    exact .inr (Suite.encryptsBit_iff.mpr ⟨j, by omega, henc⟩)

/-- Special soundness of `bitOK`. Two accepted ballots with the same
    ciphertext and the same recomputed commitments that split the challenge
    differently show that the ciphertext encrypts zero or one. -/
theorem bitOK_sound {key : Nat} (hkey : member key = true) {pin pin' : Bytes}
    {b b' : Ballot} (h : bitOK pin key b = true) (h' : bitOK pin' key b' = true)
    (hsame : b'.ct = b.ct) (hzero : zeroCommit key b' = zeroCommit key b)
    (hone : oneCommit key b' = oneCommit key b)
    (hsplit : b'.zero.c ≠ b.zero.c ∨ b'.one.c ≠ b.one.c) : EncryptsBit key b.ct := by
  obtain ⟨hct, hz, ho, -⟩ := bitOK_iff.mp h
  obtain ⟨-, hz', ho', -⟩ := bitOK_iff.mp h'
  rcases bit_openings hkey hct hsame hz ho hz' ho' hzero hone with ⟨h0, h1⟩ | henc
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

/-- `forcedBit` is the forced value of a limit proof with two branches. -/
theorem forcedBit_eq (key : Nat) (ct : Cipher) (zero one : Bytes) :
    forcedBit key ct zero one = int4096.forcedLimit key ct [zero, one] := by
  simp only [Suite.forcedLimit, Suite.forcedSum, Nat.add_zero]
  rfl

/-- The unique-challenge form of `bitOK`. If an accepted ballot's ciphertext
    encrypts neither zero nor one, the hash `bitOK` computed equals
    `forcedBit`, a value fixed by the key, the ciphertext and the two
    commitments. All four are part of the hash input. This is
    `Suite.Laws.answers_forced` for the limit one.

    That a hash equals a value fixed by its own input with probability about
    `1 / q` is the random-oracle argument. It is not formalised. -/
theorem bitOK_forced {key : Nat} (hkey : member key = true) {pin : Bytes}
    {b : Ballot} (h : bitOK pin key b = true) (hfalse : ¬ EncryptsBit key b.ct) :
    bitChallenge pin key b = forcedBit key b.ct (zeroCommit key b) (oneCommit key b) := by
  obtain ⟨hct, hanswers⟩ := bitOK_limit.mp h
  rw [forcedBit_eq, ← bit_commits]
  exact int4096_laws.answers_forced hkey (valid_inGroup hct) hanswers
    fun hup => hfalse (Suite.encryptsBit_iff.mpr hup)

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
theorem contest_sound {key : Nat} (hkey : member key = true)
    {votes : List Cipher} (hvotes : ∀ ct ∈ votes, ct.valid = true) {statement statement' : Bytes}
    {s s' : Response} (h : ContestProof key statement votes s)
    (h' : ContestProof key statement' votes s') (hne : s.c ≠ s'.c)
    (hsame : commitments g key (product votes).a (mul (product votes).b (power g (q - 1))) s =
      commitments g key (product votes).a (mul (product votes).b (power g (q - 1))) s') :
    Encrypts key (product votes) 1 := by
  have hin := product_inGroup (fun ct hct => valid_inGroup (hvotes ct hct))
  exact (encrypts_one_iff hkey hin.2).mpr (chaum_pedersen_sound g_member hkey hin.1
    (shifted_member hin) h.valid h'.valid hne hsame)

/-- The unique-challenge form of the contest proof. If the product of the
    selections does not encrypt one, the hash an accepted contest proof was
    compared with equals `forcedChallenge`, a value fixed by the key, the
    product and the commitment. The commitment is part of the hash input. The
    key and the product enter it through the pin and the digest of the encoded
    selections that `checkContest` places in `statement`. -/
theorem contest_forced {key : Nat} (hkey : member key = true)
    {votes : List Cipher} (hvotes : ∀ ct ∈ votes, ct.valid = true) {statement : Bytes}
    {s : Response} (h : ContestProof key statement votes s)
    (hfalse : ¬ Encrypts key (product votes) 1) :
    num (hash "one" (statement ++
      commitments g key (product votes).a (mul (product votes).b (power g (q - 1))) s)) % q =
      forcedChallenge g key (product votes).a (mul (product votes).b (power g (q - 1)))
        (commitments g key (product votes).a (mul (product votes).b (power g (q - 1))) s) := by
  have hin := product_inGroup (fun ct hct => valid_inGroup (hvotes ct hct))
  rw [← h.challenge]
  exact chaum_pedersen_forced g_member hkey hin.1 (shifted_member hin) h.valid
    (fun hs => hfalse ((encrypts_one_iff hkey hin.2).mpr hs))

/-! ## The share proof -/

/-- A guardian's public share key is a member when the election key and the
    slope are. -/
theorem shareKey_member {e : Election} (hkey : member e.key = true)
    (hslope : member e.slope = true) (i : Nat) : member (e.shareKey i) = true :=
  member_mul hkey (member_power hslope i)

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
theorem share_sound {e : Election} (hkey : member e.key = true)
    (hslope : member e.slope = true) {close close' : Bytes} {i j j' : Nat} {ct : Cipher}
    (hct : member ct.a = true) {d : Nat} {s s' : Response} (h : ShareProof e close i j ct d s)
    (h' : ShareProof e close' i j' ct d s') (hne : s.c ≠ s'.c)
    (hsame : commitments g ct.a (e.shareKey i) d s = commitments g ct.a (e.shareKey i) d s') :
    HonestShare e i ct d :=
  chaum_pedersen_sound g_member hct (shareKey_member hkey hslope i) h.member h.valid h'.valid
    hne hsame

/-- The unique-challenge form of the share proof. If the factor is not honest,
    the hash an accepted share proof was compared with equals
    `forcedChallenge`, a value fixed by the ciphertext, the share key, the
    factor and the commitment. All four are part of the hash input. -/
theorem share_forced {e : Election} (hkey : member e.key = true)
    (hslope : member e.slope = true) {close : Bytes} {i j : Nat} {ct : Cipher}
    (hct : member ct.a = true) {d : Nat} {s : Response} (h : ShareProof e close i j ct d s)
    (hfalse : ¬ HonestShare e i ct d) :
    num (hash "share" (close ++ word i ++ word j ++ point (e.shareKey i) ++ ct.bytes ++ point d ++
      commitments g ct.a (e.shareKey i) d s)) % q =
      forcedChallenge g ct.a (e.shareKey i) d (commitments g ct.a (e.shareKey i) d s) := by
  rw [← h.challenge]
  exact chaum_pedersen_forced g_member hct (shareKey_member hkey hslope i) h.member h.valid
    hfalse

/-! ## The forced values are functions of the hash inputs

`bitOK_forced` and `share_forced` compare a hash with a value computed from
the statement and the commitments. The two theorems below show that the hash
input determines both, so the forced value is a function of the hash input.

No such theorem is stated for the contest proof. Its hash input holds the
commitment, but not the key and not the product of the selections. Those are
bound to it through two digests: the pin at the start of the scope, and the
digest of the encoded selections. -/

private theorem commitments_size (left right publicLeft publicRight : Nat) (s : Response) :
    (commitments left right publicLeft publicRight s).size = 1024 :=
  int4096_laws.commitments_size left right publicLeft publicRight s

private theorem bytes_size (ct : Cipher) : ct.bytes.size = 1024 :=
  int4096_laws.cipherBytes_size ct

private theorem bytes_injective {x y : Cipher} (hx : InGroup x) (hy : InGroup y)
    (h : x.bytes = y.bytes) : x = y :=
  int4096_laws.cipherBytes_injective hx hy h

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
  exact ⟨point_injective (mul_lt _ _) (mul_lt _ _) hk,
    bytes_injective hct hct' hbytes, point_injective hd hd' hfactor, ht⟩

end SafeVote.Box
