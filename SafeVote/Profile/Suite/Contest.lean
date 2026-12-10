import SafeVote.Profile.Suite.Limit

/-! # The contest rule over a suite

A contest lets a voter select up to `limit` of its options. A ballot carries
one ciphertext for every option. It proves that every one of them encrypts
zero or one, and that their product encrypts a number from zero to `limit`.
Both are limit proofs: the first with limit one on the option's ciphertext,
the second on the product.

This file states what follows.

* `selections_count` and `limit_selections`: if every option encrypts zero or
  one and the product encrypts a number up to `limit`, at most `limit`
  options encrypt one. With a product that encrypts exactly one this is "one
  selection per contest".
* `contestOK` is the executable check of one contest, and `contest_limit`
  and `contest_forced` are the rule for a contest that passed it. The second
  names what must have happened if the rule fails: a hash equals a value
  fixed by its own input.
* `columns_bound` and `totals_bound`: if every counted ballot keeps the rule,
  the totals of the contest's options sum to at most `limit` times the number
  of ballots.

The contexts are opaque byte strings. A record format decides what they
hold. -/

namespace SafeVote.Profile

/-- One option of a contest as a ballot carries it: the context its proof
    hashes, the ciphertext, and a limit proof with two branches. -/
structure Selection (G : Type) where
  context : Bytes
  ct : Cipher G
  proof : List Response

namespace Suite
variable {G : Type}

/-! ## The checks -/

/-- The check of one option. The ciphertext is valid, and the proof is an
    accepted limit proof with limit one for it. -/
def selectionOK [BEq G] (S : Suite G) (key : G) (o : Selection G) : Bool :=
  S.validCipher o.ct && S.limitOK o.context key o.ct 1 o.proof

/-- The check of one contest. Every option passes `selectionOK`, and `proof`
    is an accepted limit proof for the product of the options' ciphertexts. -/
def contestOK [BEq G] (S : Suite G) (key : G) (context : Bytes) (limit : Nat)
    (options : List (Selection G)) (proof : List Response) : Bool :=
  options.all (S.selectionOK key) &&
    S.limitOK context key (S.product (options.map (·.ct))) limit proof

/-- `contestOK` accepts exactly when every option carries a valid ciphertext
    with an accepted proof and the product carries an accepted limit proof. -/
theorem contestOK_iff [BEq G] {S : Suite G} {key : G} {context : Bytes} {limit : Nat}
    {options : List (Selection G)} {proof : List Response} :
    S.contestOK key context limit options proof = true ↔
      (∀ o ∈ options, S.validCipher o.ct = true ∧ S.limitOK o.context key o.ct 1 o.proof = true) ∧
        S.limitOK context key (S.product (options.map (·.ct))) limit proof = true := by
  simp only [contestOK, selectionOK, Bool.and_eq_true, List.all_eq_true]

/-- A proof was accepted for an option although its ciphertext encrypts
    neither zero nor one, and the hash the proof was compared with equals
    `forcedLimit`. The random-oracle argument bounds the chance of this event.
    That argument is not formalised. -/
def ForgedSelection (S : Suite G) (key : G) (o : Selection G) : Prop :=
  ¬ S.EncryptsBit key o.ct ∧
    S.limitChallenge o.context key o.ct 1 o.proof =
      S.forcedLimit key o.ct (S.branchCommits key o.ct.a o.ct.b o.proof)

/-- A limit proof was accepted for `ct` although `ct` encrypts no number up
    to `limit`, and the hash the proof was compared with equals
    `forcedLimit`. -/
def ForgedLimit (S : Suite G) (key : G) (context : Bytes) (ct : Cipher G) (limit : Nat)
    (proof : List Response) : Prop :=
  ¬ S.EncryptsUpTo key ct limit ∧
    S.limitChallenge context key ct limit proof =
      S.forcedLimit key ct (S.branchCommits key ct.a ct.b proof)

/-! ## Counting by columns -/

private theorem sum_map_zero {α : Type} (l : List α) : (l.map fun _ => 0).sum = 0 := by
  induction l with
  | nil => rfl
  | cons _ _ ih => rw [List.map_cons, List.sum_cons, ih]

private theorem sum_map_add {α : Type} (f g : α → Nat) (l : List α) :
    (l.map fun x => f x + g x).sum = (l.map f).sum + (l.map g).sum := by
  induction l with
  | nil => rfl
  | cons x xs ih =>
    simp only [List.map_cons, List.sum_cons, ih]
    omega

private theorem sum_map_le {α : Type} {f : α → Nat} {bound : Nat} {l : List α}
    (h : ∀ x ∈ l, f x ≤ bound) : (l.map f).sum ≤ bound * l.length := by
  induction l with
  | nil => exact Nat.le_refl 0
  | cons x xs ih =>
    have hx := h x (List.mem_cons_self ..)
    have hxs := ih fun y hy => h y (List.mem_cons_of_mem _ hy)
    rw [List.map_cons, List.sum_cons, List.length_cons, Nat.mul_succ]
    omega

theorem ones_nil (S : Suite G) (key : G) : S.ones key [] = 0 := rfl

theorem ones_cons (S : Suite G) (key : G) (ct : Cipher G) (cts : List (Cipher G)) :
    S.ones key (ct :: cts) = S.ones key [ct] + S.ones key cts := by
  simp only [ones, List.countP_cons, List.countP_nil]
  omega

/-- The ones of one ballot, counted option by option. -/
private theorem ones_row (S : Suite G) (key : G) : ∀ b : List (Cipher G),
    ((List.range b.length).map fun k => S.ones key (b[k]?).toList).sum = S.ones key b
  | [] => rfl
  | x :: xs => by
    rw [List.length_cons, List.range_succ_eq_map, List.map_cons, List.sum_cons, List.map_map,
      ones_cons S key x xs, ← ones_row S key xs]
    rfl

/-- Counting the ones by options is counting them by ballots. `ballots` holds
    the ciphertexts of one contest for every ballot, and column `k` is the
    ciphertext of option `k` on every ballot. -/
theorem ones_columns (S : Suite G) (key : G) {width : Nat} :
    ∀ {ballots : List (List (Cipher G))}, (∀ b ∈ ballots, b.length = width) →
      ((List.range width).map fun k => S.ones key (ballots.filterMap (·[k]?))).sum =
        (ballots.map (S.ones key)).sum
  | [], _ => by
    simp only [List.filterMap_nil, ones_nil, List.map_nil, List.sum_nil]
    exact sum_map_zero _
  | b :: bs, h => by
    have hb : b.length = width := h b (List.mem_cons_self ..)
    have hsplit : (fun k : Nat => S.ones key ((b :: bs).filterMap (·[k]?))) =
        fun k => S.ones key (b[k]?).toList + S.ones key (bs.filterMap (·[k]?)) :=
      funext fun k => by
        rw [List.filterMap_cons]
        cases b[k]? with
        | none => simp only [Option.toList_none, ones_nil, Nat.zero_add]
        | some x => exact ones_cons S key x _
    rw [hsplit, sum_map_add, ones_columns S key fun b' hb' => h b' (List.mem_cons_of_mem _ hb'),
      List.map_cons, List.sum_cons, ← hb, ones_row]

/-! ## The totals -/

/-- The bound on the columns. `ballots` holds the ciphertexts of one contest
    for every counted ballot whose style contains the contest, `width` of them
    each. If every ballot has at most `limit` options that encrypt one, the
    numbers of ones in the contest's columns sum to at most `limit` times the
    number of ballots. -/
theorem columns_bound (S : Suite G) (key : G) {width limit : Nat}
    {ballots : List (List (Cipher G))} (hwidth : ∀ b ∈ ballots, b.length = width)
    (hrule : ∀ b ∈ ballots, S.ones key b ≤ limit) :
    ((List.range width).map fun k => S.ones key (ballots.filterMap (·[k]?))).sum ≤
      limit * ballots.length := by
  rw [ones_columns S key hwidth]
  exact sum_map_le hrule

/-- The totals bound. `totals` holds one total for every option of the
    contest, and each total is the number of ballots that encrypt one for its
    option. That is what `columns_sound` concludes for a column of an accepted
    tally. If every ballot has at most `limit` options that encrypt one, the
    totals sum to at most `limit` times the number of ballots. -/
theorem totals_bound (S : Suite G) (key : G) {width limit : Nat}
    {ballots : List (List (Cipher G))} (hwidth : ∀ b ∈ ballots, b.length = width)
    (hrule : ∀ b ∈ ballots, S.ones key b ≤ limit) {totals : List Nat}
    (hlen : totals.length = width)
    (htotals : ∀ (k n : Nat), totals[k]? = some n →
      n = S.ones key (ballots.filterMap (·[k]?))) :
    totals.sum ≤ limit * ballots.length := by
  have h : totals =
      (List.range width).map fun k : Nat => S.ones key (ballots.filterMap (·[k]?)) := by
    apply List.ext_getElem
    · rw [List.length_map, List.length_range, hlen]
    · intro k hk _
      rw [List.getElem_map, List.getElem_range]
      exact htotals k _ (List.getElem?_eq_getElem hk)
  rw [h]
  exact columns_bound S key hwidth hrule

namespace Laws
variable {S : Suite G}

/-! ## The rule -/

/-- The product of ciphertexts that each encrypt zero or one encrypts the
    number of them that encrypt one. If it encrypts `m`, both below `q`, then
    `m` is that number. -/
theorem selections_count (L : S.Laws) {key : G} (hkey : S.member key = true)
    {votes : List (Cipher G)} (hlen : votes.length < S.q)
    (hbits : ∀ ct ∈ votes, S.EncryptsBit key ct) {m : Nat} (hm : m < S.q)
    (h : S.Encrypts key (S.product votes) m) : S.ones key votes = m := by
  obtain ⟨parts, rfl, hle⟩ := bits_parts hbits
  have hsum := sum_le_length hle
  rw [List.length_map] at hlen
  rw [L.product_lifted hkey] at h
  obtain ⟨r, hr⟩ := h
  rw [L.ones_parts hkey hle]
  exact L.lifted_number hkey (by omega) hm hr

/-- The contest rule. If every option of a contest encrypts zero or one and
    their product encrypts a number up to `limit`, at most `limit` options
    encrypt one. The first condition is the statement of the options' proofs
    and the second the statement of the limit proof. -/
theorem limit_selections (L : S.Laws) {key : G} (hkey : S.member key = true)
    {votes : List (Cipher G)} (hlen : votes.length < S.q)
    (hbits : ∀ ct ∈ votes, S.EncryptsBit key ct) {limit : Nat}
    (h : S.EncryptsUpTo key (S.product votes) limit) : S.ones key votes ≤ limit := by
  obtain ⟨m, hm, henc⟩ := h
  by_cases hq : m < S.q
  · rw [L.selections_count hkey hlen hbits hq henc]
    exact hm
  · have hcount : S.ones key votes ≤ votes.length := List.countP_le_length
    omega

/-- Completeness for a contest. The product of lifted encryptions is the
    lifted encryption of the sums of the nonces and of the numbers, so
    `limitOK` accepts for the product what `limitProve` returns for those
    sums. -/
theorem limitProve_product (L : S.Laws) {context : Bytes} {key : G}
    (hkey : S.member key = true) {limit witness : Nat} {parts : List (Nat × Nat)}
    {sims rs : List Response}
    (h : S.limitProve context key limit (parts.map (·.1)).sum (parts.map (·.2)).sum witness sims =
      .ok rs) :
    S.limitOK context key (S.product (parts.map fun x => S.lifted key x.1 x.2)) limit rs =
      true := by
  rw [L.product_lifted hkey]
  exact L.limitProve_accepted hkey h

/-- The contest rule for a contest that passed `contestOK`. Every option
    carries a valid ciphertext with an accepted proof, and the product carries
    an accepted limit proof. If the statements of those proofs hold, at most
    `limit` options encrypt one. -/
theorem contest_limit [BEq G] (L : S.Laws) {key : G} (hkey : S.member key = true)
    {context : Bytes} {limit : Nat} {options : List (Selection G)} {proof : List Response}
    (h : S.contestOK key context limit options proof = true) (hlen : options.length < S.q) :
    (∀ o ∈ options, S.validCipher o.ct = true ∧ S.limitOK o.context key o.ct 1 o.proof = true) ∧
      S.limitOK context key (S.product (options.map (·.ct))) limit proof = true ∧
        ((∀ o ∈ options, S.EncryptsBit key o.ct) →
          S.EncryptsUpTo key (S.product (options.map (·.ct))) limit →
            S.ones key (options.map (·.ct)) ≤ limit) := by
  obtain ⟨hoptions, hproof⟩ := contestOK_iff.mp h
  refine ⟨hoptions, hproof, fun hbits hlimit => ?_⟩
  refine L.limit_selections hkey (by rw [List.length_map]; exact hlen) (fun ct hct => ?_) hlimit
  obtain ⟨o, ho, rfl⟩ := List.mem_map.mp hct
  exact hbits o ho

/-- The contest rule with the failure cases named. For a contest that passed
    `contestOK`, at most `limit` options encrypt one, or an option has an
    accepted proof although its ciphertext encrypts neither zero nor one, or
    the limit proof was accepted although the product encrypts no number up
    to `limit`. In each of those cases the hash the proof was compared with
    equals its forced value. The theorem does not say that those cases are
    unlikely. -/
theorem contest_forced [BEq G] (L : S.Laws) {key : G} (hkey : S.member key = true)
    {context : Bytes} {limit : Nat} {options : List (Selection G)} {proof : List Response}
    (h : S.contestOK key context limit options proof = true) (hlen : options.length < S.q) :
    S.ones key (options.map (·.ct)) ≤ limit ∨ (∃ o ∈ options, S.ForgedSelection key o) ∨
      S.ForgedLimit key context (S.product (options.map (·.ct))) limit proof := by
  obtain ⟨hoptions, hproof, hrule⟩ := L.contest_limit hkey h hlen
  by_cases hbits : ∀ o ∈ options, S.EncryptsBit key o.ct
  · by_cases hlimit : S.EncryptsUpTo key (S.product (options.map (·.ct))) limit
    · exact .inl (hrule hbits hlimit)
    · have hin : S.InGroup (S.product (options.map (·.ct))) :=
        L.product_inGroup fun ct hct => by
          obtain ⟨o, ho, rfl⟩ := List.mem_map.mp hct
          exact valid_inGroup (hoptions o ho).1
      exact .inr (.inr ⟨hlimit, L.limitOK_forced hkey hin hproof hlimit⟩)
  · obtain ⟨o, hno⟩ := Classical.not_forall.mp hbits
    obtain ⟨ho, hfalse⟩ := Classical.not_imp.mp hno
    exact .inr (.inl ⟨o, ho, hfalse, L.limitOK_forced hkey (valid_inGroup (hoptions o ho).1)
      (hoptions o ho).2 fun hup => hfalse (encryptsBit_iff.mpr hup)⟩)

end Laws
end Suite
end SafeVote.Profile
