import SafeVote.Profile.Suite.Proofs

/-! # Limit proofs over a suite

A limit proof shows that a ciphertext encrypts one of the numbers 0, 1, …,
`limit` without saying which. It has one branch for every number. Branch `j`
is a Chaum-Pedersen check for the statement "the ciphertext encrypts `j`":
after dividing the second component by `g` `j` times, one exponent takes `g`
to the first component and the key to the second. The prover answers the
branch that is true and simulates the others. The verifier checks every
branch and that the challenges of the branches sum to the hash modulo `q`.

With `limit` one this is the proof that a ciphertext encrypts zero or one.

This file defines the executable check `limitOK` and an executable prover
`limitProve`, and proves for any suite with its laws:

* `limitOK_iff`: what the check accepts.
* `limit_openings` and `limitOK_sound`: special soundness. Two openings of
  the same commitments that differ in one challenge show that the ciphertext
  encrypts a number up to the limit.
* `limitOK_forced`: the unique-challenge form. If the ciphertext encrypts no
  number up to the limit, the hash of an accepted proof equals `forcedLimit`,
  a value fixed by the key, the ciphertext and the commitments.
* `answers_sound` and `answers_forced`: the same two for `answersOK`, the
  part of the check that takes the challenge as a number. A record format
  that hashes other bytes uses these.
* `limit_input_fixes`: the hash input determines the context, the key, the
  ciphertext, the limit and every commitment, so that value is a function of
  the hash input.
* `limitProveWith_accepted`: completeness for a record format's own challenge
  function, provided its outputs are below the group order.
* `limitProve_accepted`: completeness for the suite's original transcript.

The context is an opaque byte string. A record format decides what it holds.
The check does not test the ciphertext. The theorems ask that both of its
components are members, which a verifier knows of a ciphertext it validated
or multiplied from validated ones.

That a hash equals a value fixed by its own input with probability about
`1 / q` is the random-oracle argument. It is not formalised here. -/

namespace SafeVote.Profile.Suite
variable {G : Type}

/-! ## The statement -/

/-- `ct` is a lifted encryption under `key` of a number from zero to `limit`. -/
def EncryptsUpTo (S : Suite G) (key : G) (ct : Cipher G) (limit : Nat) : Prop :=
  ∃ m, m ≤ limit ∧ S.Encrypts key ct m

/-- Encrypting zero or one is encrypting a number up to one. -/
theorem encryptsBit_iff {S : Suite G} {key : G} {ct : Cipher G} :
    S.EncryptsBit key ct ↔ S.EncryptsUpTo key ct 1 := by
  constructor
  · rintro (h | h)
    · exact ⟨0, Nat.zero_le 1, h⟩
    · exact ⟨1, Nat.le_refl 1, h⟩
  · rintro ⟨m, hm, h⟩
    rcases Nat.le_one_iff_eq_zero_or_eq_one.mp hm with rfl | rfl
    · exact .inl h
    · exact .inr h

/-! ## The branches -/

/-- `b` divided by `g`, `j` times. -/
def lowered (S : Suite G) (b : G) : Nat → G
  | 0 => b
  | j + 1 => S.lowered (S.mul b S.gInv) j

theorem lowered_succ (S : Suite G) : ∀ (b : G) (j : Nat),
    S.lowered b (j + 1) = S.mul (S.lowered b j) S.gInv
  | _, 0 => rfl
  | b, j + 1 => lowered_succ S (S.mul b S.gInv) j

/-- The commitment bytes a verifier recomputes for the branches of a limit
    proof, one for every answer. The branch at position `j` is the
    Chaum-Pedersen check for the pair `a` and `b` divided by `g` `j` times,
    to the bases `g` and `key`. -/
def branchCommits (S : Suite G) (key a : G) : G → List Response → List Bytes
  | _, [] => []
  | b, s :: rest => S.commitments S.g key a b s :: S.branchCommits key a (S.mul b S.gInv) rest

theorem branchCommits_length (S : Suite G) (key a : G) : ∀ (b : G) (rs : List Response),
    (S.branchCommits key a b rs).length = rs.length
  | _, [] => rfl
  | b, _ :: rest => by
    rw [branchCommits, List.length_cons, List.length_cons, branchCommits_length S key a _ rest]

/-- The branches after the first `xs.length` are the branches for `b` divided
    by `g` that many times. -/
theorem branchCommits_append (S : Suite G) (key a : G) : ∀ (b : G) (xs ys : List Response),
    S.branchCommits key a b (xs ++ ys) =
      S.branchCommits key a b xs ++ S.branchCommits key a (S.lowered b xs.length) ys
  | _, [], _ => rfl
  | b, x :: xs, ys => by
    simp only [List.cons_append, branchCommits, List.length_cons, lowered]
    rw [branchCommits_append S key a (S.mul b S.gInv) xs ys]

/-! ## The check -/

/-- The bytes a limit proof hashes: the context, the key, the ciphertext, the
    commitments of every branch and the limit. The limit comes last and has a
    fixed width. Every field between the context and the limit has a width
    that the limit determines. The bytes therefore determine every field, for
    a context of any length (`limit_input_fixes`). -/
def limitInput (S : Suite G) (context : Bytes) (key : G) (ct : Cipher G) (limit : Nat)
    (commits : List Bytes) : Bytes :=
  context ++ S.encode key ++ S.cipherBytes ct ++ join commits ++ fixed S.scalarBytes limit

/-- A record format binds its context in a closure. The arguments are the
    public key, ciphertext, inclusive limit and one commitment pair per branch
    in ascending order, each encoded as `S.encode R ++ S.encode T`. -/
abbrev RangeChallenge (G : Type) := G → Cipher G → Nat → List Bytes → Nat

/-- The suite's original transcript and challenge. -/
def defaultRangeChallenge (S : Suite G) (context : Bytes) : RangeChallenge G :=
  fun key ct limit commits => S.challenge (S.limitInput context key ct limit commits)

/-- The challenge a limit proof has to meet: the challenge of the suite for
    the hash input with the recomputed commitments. -/
def limitChallenge (S : Suite G) (context : Bytes) (key : G) (ct : Cipher G) (limit : Nat)
    (rs : List Response) : Nat :=
  S.defaultRangeChallenge context key ct limit (S.branchCommits key ct.a ct.b rs)

/-- Reject malformed responses before recomputing any commitments. -/
private def checkAnswers (S : Suite G) (limit : Nat) (rs : List Response)
    (target : Unit → Nat) : Bool :=
  limit < S.q && rs.length == limit + 1 && rs.all S.validResponse &&
    (rs.map (·.c)).sum % S.q == target ()

/-- The part of the check that does not depend on the bytes that are hashed.
    The limit is below `q`, there is one answer for every number from zero to
    the limit, every answer is valid, and the challenges sum to `target`
    modulo `q`. A record format with another hash input runs this with its own
    challenge as `target`. -/
def answersOK (S : Suite G) (limit : Nat) (rs : List Response) (target : Nat) : Bool :=
  S.checkAnswers limit rs (fun _ => target)

theorem answersOK_iff {S : Suite G} {limit : Nat} {rs : List Response} {target : Nat} :
    S.answersOK limit rs target = true ↔
      limit < S.q ∧ rs.length = limit + 1 ∧ (∀ s ∈ rs, S.validResponse s = true) ∧
        (rs.map (·.c)).sum % S.q = target := by
  simp only [answersOK, checkAnswers, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq, List.all_eq_true,
    and_assoc]

/-- Recompute the commitments and apply the record format's challenge. -/
def limitOKWith (S : Suite G) (challenge : RangeChallenge G) (key : G) (ct : Cipher G)
    (limit : Nat) (rs : List Response) : Bool :=
  S.checkAnswers limit rs fun _ => challenge key ct limit (S.branchCommits key ct.a ct.b rs)

theorem limitOKWith_iff {S : Suite G} {challenge : RangeChallenge G} {key : G} {ct : Cipher G}
    {limit : Nat} {rs : List Response} :
    S.limitOKWith challenge key ct limit rs = true ↔
      limit < S.q ∧ rs.length = limit + 1 ∧ (∀ s ∈ rs, S.validResponse s = true) ∧
        (rs.map (·.c)).sum % S.q = challenge key ct limit (S.branchCommits key ct.a ct.b rs) :=
  answersOK_iff (target := challenge key ct limit (S.branchCommits key ct.a ct.b rs))

/-- The check of a limit proof `rs` for the ciphertext `ct`: `answersOK` with
    the challenge derived from the context, the key, the ciphertext, the
    limit and the recomputed commitments. -/
def limitOK (S : Suite G) (context : Bytes) (key : G) (ct : Cipher G) (limit : Nat)
    (rs : List Response) : Bool :=
  S.limitOKWith (S.defaultRangeChallenge context) key ct limit rs

/-- `limitOK` accepts exactly a limit below `q`, one valid answer for every
    number from zero to the limit, and challenges that sum to the derived
    challenge modulo `q`. -/
theorem limitOK_iff {S : Suite G} {context : Bytes} {key : G} {ct : Cipher G} {limit : Nat}
    {rs : List Response} :
    S.limitOK context key ct limit rs = true ↔
      limit < S.q ∧ rs.length = limit + 1 ∧ (∀ s ∈ rs, S.validResponse s = true) ∧
        (rs.map (·.c)).sum % S.q = S.limitChallenge context key ct limit rs :=
  limitOKWith_iff (challenge := S.defaultRangeChallenge context)

/-! ## The forced value -/

/-- The sum of the challenges that the commitment bytes `ts` force when no
    branch is true. The definition mentions no hash. -/
noncomputable def forcedSum (S : Suite G) (key a : G) : G → List Bytes → Nat
  | _, [] => 0
  | b, t :: ts => S.forcedChallenge S.g key a b t + S.forcedSum key a (S.mul b S.gInv) ts

/-- The challenge that the commitment bytes force for a ciphertext that
    encrypts no number of a branch. The definition mentions no hash. It
    depends only on the key, the ciphertext and the commitment bytes. -/
noncomputable def forcedLimit (S : Suite G) (key : G) (ct : Cipher G) (commits : List Bytes) :
    Nat :=
  S.forcedSum key ct.a ct.b commits % S.q

/-! ## The prover -/

/-- The commitments of an honest prover whose ciphertext encrypts `m`. Branch
    `m` is made with the witness. Every other branch is recomputed from its
    simulated answer. -/
def proverCommits (S : Suite G) (key : G) (ct : Cipher G) (m witness : Nat)
    (sims : List Response) : List Bytes :=
  S.branchCommits key ct.a ct.b (sims.take m) ++
    (S.encode (S.power S.g witness) ++ S.encode (S.power key witness)) ::
      S.branchCommits key ct.a (S.lowered ct.b (m + 1)) (sims.drop m)

/-- Offline preparation of a limit proof, for research and tests. The
    ciphertext is the lifted encryption of `m` under `key` with the nonce
    `nonce`, and `m` is at most `limit`. The witness and the simulated answers
    come from the host: `sims` holds one answer for every branch except branch
    `m`, in the order of the branches. This implementation offers no
    constant-time execution guarantee. -/
def limitProveWith (S : Suite G) (challenge : RangeChallenge G) (key : G)
    (limit nonce m witness : Nat)
    (sims : List Response) : Check (List Response) :=
  if limit < S.q && m ≤ limit && sims.length == limit && 0 < witness && witness < S.q &&
      sims.all S.validResponse then
    let ct := S.lifted key nonce m
    let total := challenge key ct limit (S.proverCommits key ct m witness sims)
    let c := (total + S.q - (sims.map (·.c)).sum % S.q) % S.q
    .ok (sims.take m ++ ⟨c, (witness + S.q - c * nonce % S.q) % S.q⟩ :: sims.drop m)
  else .error "invalid-randomness"

/-- Offline preparation with the suite's original transcript. -/
def limitProve (S : Suite G) (context : Bytes) (key : G) (limit nonce m witness : Nat)
    (sims : List Response) : Check (List Response) :=
  S.limitProveWith (S.defaultRangeChallenge context) key limit nonce m witness sims

namespace Laws
variable {S : Suite G}

/-! ## Special soundness -/

/-- Two openings of the same branch commitments for a pair of members carry
    the same challenge in every branch, or the pair encrypts the number of a
    branch. This is special soundness and the unique-challenge form in one
    statement. -/
theorem limit_openings (L : S.Laws) {key a : G} (hkey : S.member key = true)
    (ha : S.member a = true) : ∀ {b : G}, S.member b = true → ∀ {rs rs' : List Response},
      (∀ s ∈ rs, S.validResponse s = true) → (∀ s ∈ rs', S.validResponse s = true) →
        S.branchCommits key a b rs' = S.branchCommits key a b rs →
          rs'.map (·.c) = rs.map (·.c) ∨ ∃ j, j < rs.length ∧ S.Encrypts key ⟨a, b⟩ j
  | _, _, [], [], _, _, _ => .inl rfl
  | _, _, [], _ :: _, _, _, h => by simp [branchCommits] at h
  | _, _, _ :: _, [], _, _, h => by simp [branchCommits] at h
  | b, hb, s :: rest, s' :: rest', hrs, hrs', h => by
    simp only [branchCommits, List.cons.injEq] at h
    obtain ⟨hhead, htail⟩ := h
    by_cases hc : s'.c = s.c
    · rcases L.limit_openings hkey ha (L.member_mul hb L.member_gInv)
          (fun t ht => hrs t (List.mem_cons_of_mem _ ht))
          (fun t ht => hrs' t (List.mem_cons_of_mem _ ht)) htail with hsame | ⟨j, hj, henc⟩
      · exact .inl (by rw [List.map_cons, List.map_cons, hc, hsame])
      · exact .inr ⟨j + 1, Nat.succ_lt_succ hj, (L.encrypts_succ_iff hkey hb j).mpr henc⟩
    · exact .inr ⟨0, Nat.succ_pos _, (L.encrypts_zero_iff hkey).mpr
        (L.chaum_pedersen_sound L.member_g hkey ha hb (hrs' s' (List.mem_cons_self ..))
          (hrs s (List.mem_cons_self ..)) hc hhead)⟩

/-- Special soundness of the check, for any way of deriving the challenge. Two
    accepted lists of answers for one ciphertext with the same recomputed
    commitments that split the challenge differently show that the ciphertext
    encrypts a number up to the limit. -/
theorem answers_sound (L : S.Laws) {key : G} (hkey : S.member key = true) {ct : Cipher G}
    (hct : S.InGroup ct) {limit limit' target target' : Nat} {rs rs' : List Response}
    (h : S.answersOK limit rs target = true) (h' : S.answersOK limit' rs' target' = true)
    (hsame : S.branchCommits key ct.a ct.b rs' = S.branchCommits key ct.a ct.b rs)
    (hsplit : rs'.map (·.c) ≠ rs.map (·.c)) : S.EncryptsUpTo key ct limit := by
  obtain ⟨-, hlen, hvalid, -⟩ := answersOK_iff.mp h
  obtain ⟨-, -, hvalid', -⟩ := answersOK_iff.mp h'
  rcases L.limit_openings hkey hct.1 hct.2 hvalid hvalid' hsame with heq | ⟨j, hj, henc⟩
  · exact absurd heq hsplit
  · exact ⟨j, by omega, henc⟩

/-- Special soundness of `limitOK`. Two accepted proofs for one ciphertext
    with the same recomputed commitments that split the challenge differently
    show that the ciphertext encrypts a number up to the limit. -/
theorem limitOK_sound (L : S.Laws) {key : G} (hkey : S.member key = true) {ct : Cipher G}
    (hct : S.InGroup ct) {context context' : Bytes} {limit limit' : Nat} {rs rs' : List Response}
    (h : S.limitOK context key ct limit rs = true)
    (h' : S.limitOK context' key ct limit' rs' = true)
    (hsame : S.branchCommits key ct.a ct.b rs' = S.branchCommits key ct.a ct.b rs)
    (hsplit : rs'.map (·.c) ≠ rs.map (·.c)) : S.EncryptsUpTo key ct limit :=
  L.answers_sound hkey hct h h' hsame hsplit

/-! ## The unique-challenge form -/

/-- If the pair encrypts the number of no branch, the challenges of valid
    answers sum to the value that their commitment bytes force. -/
theorem forced_sum (L : S.Laws) {key a : G} (hkey : S.member key = true)
    (ha : S.member a = true) : ∀ {b : G}, S.member b = true → ∀ {rs : List Response},
      (∀ s ∈ rs, S.validResponse s = true) →
        (∀ j, j < rs.length → ¬ S.Encrypts key ⟨a, b⟩ j) →
          (rs.map (·.c)).sum = S.forcedSum key a b (S.branchCommits key a b rs)
  | _, _, [], _, _ => rfl
  | b, hb, s :: rest, hrs, hnone => by
    have h0 : ¬ S.SameLog S.g key a b := fun hs =>
      hnone 0 (Nat.succ_pos _) ((L.encrypts_zero_iff hkey).mpr hs)
    have htail := L.forced_sum hkey ha (L.member_mul hb L.member_gInv)
      (fun t ht => hrs t (List.mem_cons_of_mem _ ht))
      (fun j hj henc =>
        hnone (j + 1) (Nat.succ_lt_succ hj) ((L.encrypts_succ_iff hkey hb j).mpr henc))
    simp only [List.map_cons, List.sum_cons, branchCommits, forcedSum]
    rw [← htail,
      ← L.chaum_pedersen_forced L.member_g hkey ha hb (hrs s (List.mem_cons_self ..)) h0]

/-- The unique-challenge form of the check, for any way of deriving the
    challenge. If the ciphertext encrypts no number up to the limit, the
    challenge that accepted answers were compared with equals `forcedLimit`, a
    value fixed by the key, the ciphertext and the commitments. -/
theorem answers_forced (L : S.Laws) {key : G} (hkey : S.member key = true) {ct : Cipher G}
    (hct : S.InGroup ct) {limit target : Nat} {rs : List Response}
    (h : S.answersOK limit rs target = true) (hfalse : ¬ S.EncryptsUpTo key ct limit) :
    target = S.forcedLimit key ct (S.branchCommits key ct.a ct.b rs) := by
  obtain ⟨-, hlen, hvalid, hsum⟩ := answersOK_iff.mp h
  rw [← hsum, forcedLimit, ← L.forced_sum hkey hct.1 hct.2 hvalid fun j hj henc =>
    hfalse ⟨j, by omega, henc⟩]

/-- The unique-challenge form of `limitOK`. If the ciphertext of an accepted
    proof encrypts no number up to the limit, the hash `limitOK` computed
    equals `forcedLimit`, a value fixed by the key, the ciphertext and the
    commitments. All of them are part of the hash input.

    That a hash equals a value fixed by its own input with probability about
    `1 / q` is the random-oracle argument. It is not formalised. -/
theorem limitOK_forced (L : S.Laws) {key : G} (hkey : S.member key = true) {ct : Cipher G}
    (hct : S.InGroup ct) {context : Bytes} {limit : Nat} {rs : List Response}
    (h : S.limitOK context key ct limit rs = true) (hfalse : ¬ S.EncryptsUpTo key ct limit) :
    S.limitChallenge context key ct limit rs =
      S.forcedLimit key ct (S.branchCommits key ct.a ct.b rs) :=
  L.answers_forced hkey hct h hfalse

/-! ## The hash input determines the statement -/

theorem branchCommits_size (L : S.Laws) (key a : G) : ∀ (b : G) (rs : List Response),
    ∀ t ∈ S.branchCommits key a b rs, t.size = S.eltBytes + S.eltBytes
  | _, [], _, ht => absurd ht List.not_mem_nil
  | b, s :: rest, t, ht => by
    rw [branchCommits] at ht
    rcases List.mem_cons.mp ht with rfl | ht
    · exact L.commitments_size ..
    · exact L.branchCommits_size key a _ rest t ht

/-- Two limit proofs whose hash inputs are the same bytes have the same
    context, key, ciphertext, limit and commitments. The context may have any
    length. The value `forcedLimit` of `limitOK_forced` is therefore a
    function of the hash input.

    The keys are members, the ciphertexts are in the group, the limits are
    below `q` and each proof has one answer for every number up to its limit.
    `limitOK` checks the last two. -/
theorem limit_input_fixes (L : S.Laws) {context context' : Bytes} {key key' : G}
    {ct ct' : Cipher G} {limit limit' : Nat} {rs rs' : List Response}
    (hkey : S.member key = true) (hkey' : S.member key' = true) (hct : S.InGroup ct)
    (hct' : S.InGroup ct') (hlimit : limit < S.q) (hlimit' : limit' < S.q)
    (hlen : rs.length = limit + 1) (hlen' : rs'.length = limit' + 1)
    (h : S.limitInput context key ct limit (S.branchCommits key ct.a ct.b rs) =
      S.limitInput context' key' ct' limit' (S.branchCommits key' ct'.a ct'.b rs')) :
    context = context' ∧ key = key' ∧ ct = ct' ∧ limit = limit' ∧
      S.branchCommits key ct.a ct.b rs = S.branchCommits key' ct'.a ct'.b rs' := by
  unfold limitInput at h
  obtain ⟨h1, hfield⟩ := append_inj_right h ((fixed_size ..).trans (fixed_size ..).symm)
  have hl : limit = limit' :=
    fixed_injective (Nat.lt_of_lt_of_le hlimit L.q_fits) (Nat.lt_of_lt_of_le hlimit' L.q_fits)
      hfield
  subst hl
  have hsize : ∀ (k : G) (c : Cipher G) (xs : List Response), xs.length = limit + 1 →
      (join (S.branchCommits k c.a c.b xs)).size = (S.eltBytes + S.eltBytes) * (limit + 1) :=
    fun k c xs hxs => by
      rw [join_size (L.branchCommits_size k c.a c.b xs), branchCommits_length, hxs]
  obtain ⟨h2, hjoin⟩ := append_inj_right h1
    ((hsize key ct rs hlen).trans (hsize key' ct' rs' hlen').symm)
  obtain ⟨h3, hbytes⟩ := append_inj_right h2
    ((L.cipherBytes_size _).trans (L.cipherBytes_size _).symm)
  obtain ⟨hcontext, hk⟩ := append_inj_right h3 ((L.encode_size _).trans (L.encode_size _).symm)
  exact ⟨hcontext, L.encode_injective hkey hkey' hk, L.cipherBytes_injective hct hct' hbytes, rfl,
    join_injective (by rw [branchCommits_length, branchCommits_length, hlen, hlen'])
      (L.branchCommits_size key ct.a ct.b rs) (L.branchCommits_size key' ct'.a ct'.b rs') hjoin⟩

/-! ## Completeness -/

/-- Dividing `k * g ^ m` by `g`, `m` times, leaves `k`. -/
theorem lowered_power (L : S.Laws) {k : G} (hk : S.member k = true) : ∀ m : Nat,
    S.lowered (S.mul k (S.power S.g m)) m = k
  | 0 => by rw [lowered, L.power_zero L.member_g, L.mul_one hk]
  | m + 1 => by
    rw [lowered, L.power_succ L.member_g,
      ← L.mul_assoc hk (L.member_power L.member_g m) L.member_g,
      L.mul_g_gInv (L.member_mul hk (L.member_power L.member_g m))]
    exact L.lowered_power hk m

/-- `limitOKWith` accepts the answers an honest prover assembles: the simulated
    answers of the branches before `m`, the answer computed from the witness
    for branch `m`, and the simulated answers of the branches after it. -/
private theorem accepts (L : S.Laws) {challenge : RangeChallenge G}
    (hchallenge : ∀ key ct limit commits, challenge key ct limit commits < S.q)
    {key : G} (hkey : S.member key = true)
    {ct : Cipher G} {limit nonce m witness : Nat} {sims : List Response}
    (ha : ct.a = S.power S.g nonce) (hb : S.lowered ct.b m = S.power key nonce)
    (hlimit : limit < S.q) (hm : m ≤ limit) (hlen : sims.length = limit)
    (hsims : ∀ s ∈ sims, S.validResponse s = true) :
    let total := challenge key ct limit (S.proverCommits key ct m witness sims)
    let c := (total + S.q - (sims.map (·.c)).sum % S.q) % S.q
    S.limitOKWith challenge key ct limit
      (sims.take m ++ ⟨c, (witness + S.q - c * nonce % S.q) % S.q⟩ :: sims.drop m) = true := by
  intro total c
  have hcommits : S.branchCommits key ct.a ct.b
        (sims.take m ++ ⟨c, (witness + S.q - c * nonce % S.q) % S.q⟩ :: sims.drop m) =
      S.proverCommits key ct m witness sims := by
    rw [branchCommits_append, List.length_take, Nat.min_eq_left (by omega), branchCommits,
      ← lowered_succ, proverCommits, hb, ha, L.honest_commitments L.member_g hkey nonce witness c]
  have hsum : ((sims.take m ++ ⟨c, (witness + S.q - c * nonce % S.q) % S.q⟩ :: sims.drop m).map
      (·.c)).sum = c + (sims.map (·.c)).sum := by
    have hsplit : (sims.map (·.c)).sum =
        ((sims.take m).map (·.c)).sum + ((sims.drop m).map (·.c)).sum := by
      rw [← List.sum_append, ← List.map_append, List.take_append_drop]
    rw [List.map_append, List.map_cons, List.sum_append, List.sum_cons, hsplit]
    exact Nat.add_left_comm _ _ _
  refine limitOKWith_iff.mpr ⟨hlimit, ?_, ?_, ?_⟩
  · rw [List.length_append, List.length_cons, List.length_take, List.length_drop]
    omega
  · intro s hs
    rcases List.mem_append.mp hs with hs | hs
    · exact hsims s (List.mem_of_mem_take hs)
    · rcases List.mem_cons.mp hs with rfl | hs
      · exact validResponse_iff.mpr ⟨Nat.mod_lt _ L.q_pos, Nat.mod_lt _ L.q_pos⟩
      · exact hsims s (List.mem_of_mem_drop hs)
  · rw [hcommits, hsum, ← Nat.add_mod_mod]
    exact challenge_sum (hchallenge _ _ _ _) (Nat.mod_lt _ L.q_pos)

/-- Completeness for any challenge whose result is a scalar. This range
    condition alone does not establish soundness of a transcript. -/
theorem limitProveWith_accepted (L : S.Laws) {challenge : RangeChallenge G}
    (hchallenge : ∀ key ct limit commits, challenge key ct limit commits < S.q) {key : G}
    (hkey : S.member key = true) {limit nonce m witness : Nat} {sims rs : List Response}
    (h : S.limitProveWith challenge key limit nonce m witness sims = .ok rs) :
    S.limitOKWith challenge key (S.lifted key nonce m) limit rs = true := by
  unfold limitProveWith at h
  split at h
  next hreq =>
    simp only [Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq, List.all_eq_true] at hreq
    obtain ⟨⟨⟨⟨⟨hlimit, hm⟩, hlen⟩, -⟩, -⟩, hsims⟩ := hreq
    obtain rfl := Except.ok.inj h
    exact L.accepts hchallenge hkey rfl (L.lowered_power (L.member_power hkey nonce) m)
      hlimit hm hlen hsims
  next => cases h

/-- Completeness of the limit proof. `limitOK` accepts every proof that
    `limitProve` returns, for the lifted encryption of the number under the
    nonce, with the same context, key and limit. The key must be a member. -/
theorem limitProve_accepted (L : S.Laws) {context : Bytes} {key : G}
    (hkey : S.member key = true) {limit nonce m witness : Nat} {sims rs : List Response}
    (h : S.limitProve context key limit nonce m witness sims = .ok rs) :
    S.limitOK context key (S.lifted key nonce m) limit rs = true := by
  exact L.limitProveWith_accepted (challenge := S.defaultRangeChallenge context)
    (fun _ _ _ _ => L.challenge_lt _) hkey h

end Laws
end SafeVote.Profile.Suite
