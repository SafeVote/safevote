import SafeVote.Profile.Suite.Contest

/-! An exact-mark rule for a profile that explicitly requires it. The profile
supplies its aggregate challenge and binds the original product and required
mark count. The zero proof is checked on the product divided by g^required.
The ordinary Format 2 contest verifier continues to allow undervotes. -/

namespace SafeVote.Profile.Suite
variable {G : Type}

def shifted (S : Suite G) (ct : Cipher G) (required : Nat) : Cipher G :=
  ⟨ct.a, S.lowered ct.b required⟩

def exactContestOK [BEq G] (S : Suite G) (key : G) (challenge : RangeChallenge G)
    (required : Nat) (options : List (Selection G)) (proof : List Response) : Bool :=
  decide (required ≤ options.length ∧ options.length < S.q) && S.member key &&
    options.all (S.selectionOK key) &&
    let ct := S.product (options.map (·.ct))
    S.limitOKWith (fun k _ _ => challenge k ct required) key (S.shifted ct required) 0 proof

namespace Laws
variable {S : Suite G}

theorem shifted_zero_iff (L : S.Laws) {key : G} (hk : S.member key = true)
    {ct : Cipher G} (hb : S.member ct.b = true) (required : Nat) :
    S.Encrypts key (S.shifted ct required) 0 ↔ S.Encrypts key ct required := by
  obtain ⟨a, b⟩ := ct
  induction required generalizing b with
  | zero => exact Iff.rfl
  | succ n ih =>
    exact (ih _ (L.member_mul hb L.member_gInv)).trans (L.encrypts_succ_iff hk hb n).symm

private theorem lowered_member (L : S.Laws) {b : G} (h : S.member b = true) (n : Nat) :
    S.member (S.lowered b n) = true := by
  induction n generalizing b with
  | zero => exact h
  | succ n ih => exact ih (L.member_mul h L.member_gInv)

/-- Honest openings whose marks sum to the required count yield a valid
    aggregate proof using only the sum of their nonces. -/
theorem exactContest_honest [BEq G] (L : S.Laws) {key : G} (hk : S.member key = true)
    {challenge : RangeChallenge G} (scalar : ∀ k ct n r, challenge k ct n r < S.q)
    {required witness : Nat} {options : List (Selection G)} {parts : List (Nat × Nat)}
    {proof : List Response} (bounds : required ≤ options.length ∧ options.length < S.q)
    (checked : ∀ o ∈ options, S.selectionOK key o = true)
    (openings : options.map Selection.ct = parts.map fun x => S.lifted key x.1 x.2)
    (sum : (parts.map Prod.snd).sum = required)
    (proved : S.limitProveWith (fun k _ _ => challenge k (S.product (options.map Selection.ct)) required)
      key 0 (parts.map Prod.fst).sum 0 witness [] = .ok proof) :
    S.exactContestOK key challenge required options proof = true := by
  let nonce := (parts.map Prod.fst).sum
  have product : S.product (options.map Selection.ct) = S.lifted key nonce required := by
    rw [openings, L.product_lifted hk, ← sum]
  have adjusted : S.shifted (S.product (options.map Selection.ct)) required = S.lifted key nonce 0 := by
    rw [product]
    unfold shifted lifted
    rw [L.lowered_power (L.member_power hk nonce), L.power_zero L.member_g, L.mul_one (L.member_power hk nonce)]
  simp only [exactContestOK, Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true]
  refine ⟨⟨⟨bounds, hk⟩, checked⟩, ?_⟩
  change S.limitOKWith _ key (S.shifted (S.product (options.map Selection.ct)) required) 0 proof = true
  rw [adjusted]
  exact L.limitProveWith_accepted (fun k _ _ r => scalar k _ required r) hk proved

/-- Either exactly the required number of options encrypt one, an accepted
option proof hit its forced challenge, or the accepted aggregate hit the
forced challenge for the false shifted-zero statement. -/
theorem exactContest_forced [BEq G] (L : S.Laws) {key : G}
    {challenge : RangeChallenge G} {required : Nat} {options : List (Selection G)}
    {proof : List Response} (ok : S.exactContestOK key challenge required options proof = true) :
    let votes := options.map (·.ct)
    let ct := S.product votes
    let z := S.shifted ct required
    let commits := S.branchCommits key z.a z.b proof
    S.ones key votes = required ∨ (∃ o ∈ options, S.ForgedSelection key o) ∨
      (¬ S.Encrypts key ct required ∧ challenge key ct required commits = S.forcedLimit key z commits) := by
  dsimp only
  simp only [exactContestOK, Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true,
    selectionOK] at ok
  obtain ⟨⟨⟨⟨le, len⟩, hk⟩, each⟩, zero⟩ := ok
  by_cases bits : ∀ o ∈ options, S.EncryptsBit key o.ct
  · by_cases exactSum : S.Encrypts key (S.product (options.map (·.ct))) required
    · apply Or.inl
      apply L.selections_count hk (by simpa using len) _ (Nat.lt_of_le_of_lt le len) exactSum
      intro ct mem
      obtain ⟨o, ho, rfl⟩ := List.mem_map.mp mem
      exact bits o ho
    · have group := L.product_inGroup (cts := options.map (·.ct)) fun ct mem => by
        obtain ⟨o, ho, rfl⟩ := List.mem_map.mp mem
        exact valid_inGroup (each o ho).1
      refine .inr (.inr ⟨exactSum, L.answers_forced (ct := S.shifted (S.product (options.map Selection.ct)) required) hk
        ⟨group.1, L.lowered_member group.2 required⟩ zero ?_⟩)
      rintro ⟨m, hm, enc⟩
      have : m = 0 := by omega
      subst m
      exact exactSum ((L.shifted_zero_iff hk group.2 required).mp enc)
  · obtain ⟨o, bad⟩ := Classical.not_forall.mp bits
    obtain ⟨ho, bad⟩ := Classical.not_imp.mp bad
    exact .inr (.inl ⟨o, ho, bad, L.limitOK_forced hk (valid_inGroup (each o ho).1)
      (each o ho).2 fun up => bad (encryptsBit_iff.mpr up)⟩)

end Laws
end SafeVote.Profile.Suite
