import SafeVote.Box.Transcripts

/-! # From sound proofs to the totals

`honest_total` says that a reported total is the sum of the votes if the
ballots are well formed and both shares are honest. This file replaces those
two informal conditions by the statements the proofs speak of.

* The selection proof speaks of `EncryptsBit`: a counted ciphertext is a
  lifted encryption of zero or of one under the election key.
* The share proof speaks of `HonestShare`: a factor is the aggregate's first
  component raised to the exponent of the guardian's public share key.

`sound_total` takes these as hypotheses and concludes that the total of a
column is the number of counted ciphertexts in it that encrypt one. The
election key is not assumed to be a power of `g`, and the shares are not
assumed to lie on a line. `honest_total` assumed both. Here the public share
keys recombine to the election key because `Election.shareKey` builds them
from it, and that is enough. `Profile/Suite/Threshold.lean` proves this for
any quorum over any suite. The theorems here are its theorems for the fixed
group, two guardians and the two commitments `key` and `slope`.

`recount_sound` starts from what `verified_recount` concludes and adds that
the two statements are the statements of proofs the record carries.
`recount_forced` names what must have happened if a total is wrong: a hash
computed for the record equals a value fixed by the input of that hash.
`contest_one` does the same for the contest proof: one selection per contest.

None of this says that a false statement is unlikely to pass. That is the
random-oracle argument, and it is not formalised. No assumption about the
group is left: `Profile/Parameters.lean` proves the facts about `p`, `q` and
`g` that are used here. -/

namespace SafeVote.Box
open Lean SafeVote.Profile

/-! ## A lifted encryption determines its number -/

/-- Two lifted encryptions under one key that are the same ciphertext encrypt
    the same number, for numbers below `q`. -/
theorem lifted_number {key : Nat} (hkey : member key = true) {r r' m m' : Nat}
    (hm : m < q) (hm' : m' < q) (h : lifted key r m = lifted key r' m') : m = m' :=
  int4096_laws.lifted_number hkey hm hm' h

/-- No ciphertext encrypts both zero and one. -/
theorem not_both {key : Nat} (hkey : member key = true) {ct : Cipher}
    (h0 : Encrypts key ct 0) (h1 : Encrypts key ct 1) : False :=
  int4096_laws.not_both hkey h0 h1

/-- The number of ciphertexts in the list that encrypt one under `key`. -/
noncomputable abbrev ones (key : Nat) (cts : List Cipher) : Nat := int4096.ones key cts

/-- Ciphertexts that each encrypt zero or one are lifted encryptions of
    numbers that are at most one. -/
theorem bits_parts {key : Nat} {cts : List Cipher} (h : ∀ ct ∈ cts, EncryptsBit key ct) :
    ∃ parts : List (Nat × Nat), cts = parts.map (fun x => lifted key x.1 x.2) ∧
      ∀ x ∈ parts, x.2 ≤ 1 :=
  Suite.bits_parts h

/-- For lifted encryptions of numbers that are at most one, the sum of the
    numbers is the number of ciphertexts that encrypt one. -/
theorem ones_parts {key : Nat} (hkey : member key = true)
    {parts : List (Nat × Nat)} (h : ∀ x ∈ parts, x.2 ≤ 1) :
    ones key (parts.map fun x => lifted key x.1 x.2) = (parts.map (·.2)).sum :=
  int4096_laws.ones_parts hkey h

/-! ## The public share keys recombine to the election key

The box shares its key by a line, so a quorum is two guardians. The theorems
of this section are the theorems of `Profile/Suite/Threshold.lean` for a
quorum of two and the two commitments `key` and `slope`. -/

/-- `Election.shareKey` is the share key of the suite for a sharing polynomial
    with the two commitments `key` and `slope`. -/
theorem shareKey_eq {e : Election} (hkey : member e.key = true) (i : Nat) :
    int4096.shareKey [e.key, e.slope] i = e.shareKey i := by
  unfold Suite.shareKey
  rw [Suite.shareKeyFrom, Suite.shareKeyFrom, Suite.shareKeyFrom, Nat.pow_zero,
    int4096_laws.power_one hkey, Nat.zero_add, Nat.pow_one]
  exact congrArg (mul e.key) (mul_one (power_lt e.slope i))

/-- The statement of the share proof is the statement of the suite. -/
theorem honestShare_eq {e : Election} (hkey : member e.key = true) (i : Nat) (ct : Cipher)
    (d : Nat) : int4096.HonestShare [e.key, e.slope] i ct d ↔ HonestShare e i ct d := by
  unfold Suite.HonestShare HonestShare
  rw [shareKey_eq hkey]

private theorem single_member {x : Nat} (h : member x = true) : ∀ c ∈ [x], member c = true :=
  fun c hc => by rw [List.mem_singleton.mp hc]; exact h

/-- Two honest factors, as the suite states it for a quorum of two. -/
private theorem pair_honest {e : Election} (hkey : member e.key = true) {i j : Nat} {ct : Cipher}
    {x y : Nat} (hx : HonestShare e i ct x) (hy : HonestShare e j ct y) :
    ∀ p ∈ [i, j].zip [x, y], int4096.HonestShare [e.key, e.slope] p.1 ct p.2 := by
  intro p hp
  simp only [List.zip_cons_cons, List.zip_nil_right, List.mem_cons, List.not_mem_nil,
    or_false] at hp
  rcases hp with rfl | rfl
  · exact (honestShare_eq hkey _ _ _).mpr hx
  · exact (honestShare_eq hkey _ _ _).mpr hy

/-- The two weights sum to one modulo `q`, and weighted by their indices they
    sum to zero. -/
theorem weight_sums {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j) :
    (weight i j + weight j i) % q = 1 ∧ (weight i j * i + weight j i * j) % q = 0 := by
  have h1 := weight_recombines hi hj hij 1 0
  have h0 := weight_recombines hi hj hij 0 1
  simp only [Nat.zero_mul, Nat.add_zero, Nat.mul_one, Nat.one_mul, Nat.zero_add] at h1 h0
  exact ⟨by rw [h1, Nat.mod_eq_of_lt one_lt_q], by rw [h0, Nat.zero_mod]⟩

/-- Two guardians' public share keys, raised to any exponent `r` and then to
    the two weights, multiply to the election key raised to `r`. The key and
    the slope must pass `member`. Neither has to be a power of `g`. -/
theorem shareKeys_recombine {e : Election} (hkey : member e.key = true)
    (hslope : member e.slope = true) {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j)
    (r : Nat) :
    mul (power (power (e.shareKey i) r) (weight i j))
      (power (power (e.shareKey j) r) (weight j i)) = power e.key r := by
  have h := int4096_laws.shareKeys_recombine hkey (rest := [e.slope]) (single_member hslope)
    (pair_below hi hj) (pair_nodup hij) (Nat.lt_succ_self 1) r
  rw [weights_pair hij, List.map_cons, List.map_cons, List.map_nil, shareKey_eq hkey,
    shareKey_eq hkey, recombine_pair] at h
  exact h

/-- The column equation of `columnsOK` for a lifted encryption and two honest
    shares holds only for the encrypted number, both below `q`. -/
theorem honest_column {e : Election} (hkey : member e.key = true)
    (hslope : member e.slope = true) {i j : Nat} (hi : i < q) (hj : j < q) (hij : i ≠ j)
    {r m n x y : Nat} (hx : HonestShare e i (lifted e.key r m) x)
    (hy : HonestShare e j (lifted e.key r m) y) (hm : m < q) (hn : n < q)
    (hcol : mul (mul (power x (weight i j)) (power y (weight j i))) (power g n) =
      (lifted e.key r m).b) : n = m := by
  refine int4096_laws.honest_column hkey (rest := [e.slope]) (single_member hslope)
    (pair_below hi hj) (pair_nodup hij) (Nat.lt_succ_self 1) (factors := [x, y]) rfl
    (pair_honest hkey hx hy) hm hn ?_
  rw [weights_pair hij, recombine_pair]
  exact hcol

/-! ## The reported total -/

section
variable {pin : Bytes} {wanted : Option Json} {header : Json} {rows : List Json} {b : Board}
  {keys : List Bytes} {casts : List Admission}

/-- The election key and the slope of a reachable board are members. -/
theorem reached_members (h : Reached pin wanted header rows b keys casts) :
    member b.e.key = true ∧ member b.e.slope = true := by
  obtain ⟨config, -, he, -, -⟩ := reached_election h
  exact election_members he

/-- The counted ciphertexts of column `k`: column `k` of each registered
    voter's last admitted envelope. -/
def counted (keys : List Bytes) (casts : List Admission) (k : Nat) : List Cipher :=
  (lastBallots keys casts).filterMap (·.votes[k]?)

/-- Turnout is below `q`: it is at most the declared roll size, which is below
    `2 ^ 32`. -/
theorem turnout_lt (h : Reached pin wanted header rows b keys casts) :
    (lastBallots keys casts).length < q := by
  obtain ⟨config, -, he, -, -⟩ := reached_election h
  have hroll := (election_ok he).2.2.2.2.2.1
  have hbound := turnout_bound h
  rw [turnout_eq h] at hbound
  have := q_large
  omega

/-- The total of a column is the number of counted ciphertexts that encrypt
    one, given the statements of the proofs.

    Take a board reached by accepted rows and totals that pass `columnsOK`
    for the weights of two different guardians. Suppose every counted
    ciphertext of column `k` encrypts zero or one under the election key, and
    both factors for column `k` are honest for the aggregate. Then the
    reported total of column `k` is the number of counted ciphertexts in that
    column that encrypt one.

    The two suppositions are the statements of the selection proof and of the
    share proof. `bitOK_forced` and `share_forced` say what follows when a
    check passed and its statement is false. The membership of the election
    key and the turnout bound are proven from the accepted record. The facts
    about the group are proven in `Profile/Parameters.lean`. This is
    `Suite.Laws.sound_total` for a quorum of two. -/
theorem sound_total (h : Reached pin wanted header rows b keys casts)
    {i j : Nat} {xs ys totals : List Nat}
    (hcheck : columnsOK (lastBallots keys casts).length (weight i j) (weight j i) b.aggregate
      xs ys totals = true)
    (hi : i < q) (hj : j < q) (hij : i ≠ j) {k : Nat} (hk : k < b.e.widths.sum)
    (hbits : ∀ ct ∈ counted keys casts k, EncryptsBit b.e.key ct)
    {ct : Cipher} {x y n : Nat} (hct : b.aggregate[k]? = some ct) (hx : xs[k]? = some x)
    (hy : ys[k]? = some y) (hn : totals[k]? = some n)
    (hxs : HonestShare b.e i ct x) (hys : HonestShare b.e j ct y) :
    n = ones b.e.key (counted keys casts k) := by
  obtain ⟨hkey, hslope⟩ := reached_members h
  obtain ⟨hnle, heq⟩ := columnsOK_column hcheck hct hx hy hn
  have hagg := aggregate_column h hk
  rw [hct] at hagg
  cases hagg
  refine int4096_laws.sound_total hkey (rest := [b.e.slope]) (single_member hslope)
    (pair_below hi hj) (pair_nodup hij) (Nat.lt_succ_self 1) hbits
    (List.length_filterMap_le _ _) (turnout_lt h) (factors := [x, y])
    (pair_honest hkey hxs hys) ?_
  rw [weights_pair hij]
  exact columnOK_pair hnle heq

end

/-! ## One selection per contest -/

/-- If every selection of a contest encrypts zero or one and their product
    encrypts one, exactly one selection encrypts one. The first condition is
    the statement of the selection proofs and the second the statement of the
    contest proof. -/
theorem one_selection {key : Nat} (hkey : member key = true)
    {votes : List Cipher} (hlen : votes.length < q)
    (hbits : ∀ ct ∈ votes, EncryptsBit key ct) (hone : Encrypts key (product votes) 1) :
    ones key votes = 1 := by
  obtain ⟨parts, hparts, hle⟩ := bits_parts hbits
  have hsum := Suite.sum_le_length hle
  have hplen : parts.length = votes.length := by rw [hparts, List.length_map]
  rw [hparts, ones_parts hkey hle]
  rw [hparts, product_lifted hkey] at hone
  obtain ⟨r, hr⟩ := hone
  exact lifted_number hkey (by omega) one_lt_q hr

private theorem mem_le_sum {l : List Nat} {x : Nat} (h : x ∈ l) : x ≤ l.sum := by
  induction l with
  | nil => cases h
  | cons y ys ih =>
    rw [List.sum_cons]
    rcases List.mem_cons.mp h with rfl | hmem
    · omega
    · have := ih hmem
      omega

/-- The contests of an accepted envelope. Its ciphertexts are the selections
    of the declared contests in order. Each contest carries accepted selection
    proofs and an accepted contest proof. If the statements of those proofs
    hold for a contest, exactly one of its selections encrypts one. -/
theorem contest_one {expected : Bytes} {config : Json} {e : Election}
    (he : election expected config = .ok e) {j : Json} {a : Envelope}
    (h : envelope e j = .ok a) :
    ∃ groups : List (List Cipher), a.votes = groups.flatten ∧
      groups.map List.length = e.widths ∧ ∀ group ∈ groups, ContestChecked e.key group ∧
        ((∀ ct ∈ group, EncryptsBit e.key ct) → Encrypts e.key (product group) 1 →
          ones e.key group = 1) := by
  obtain ⟨groups, hvotes, hwidths, hgood⟩ := envelope_checked h
  refine ⟨groups, hvotes, hwidths, fun group hgroup => ⟨hgood group hgroup, ?_⟩⟩
  have hkey := (election_members he).1
  have hmem : group.length ∈ e.widths := hwidths ▸ List.mem_map_of_mem hgroup
  have hsum := election_widths he
  have hle := mem_le_sum hmem
  have := q_large
  exact one_selection hkey (by omega)

/-! ## The chain from an accepted record

`verified_recount` says that an accepted record reached a board from its
rows, that two different guardians' share sets passed `decryption` against
the aggregate of that board, and that the totals passed `columnsOK`. The
theorems below start from those conclusions. -/

/-- Lists that pass `columnsOK` have the same length. -/
theorem columnsOK_length {turnout u v : Nat} {cts : List Cipher} {xs ys ns : List Nat}
    (h : columnsOK turnout u v cts xs ys ns = true) :
    xs.length = cts.length ∧ ys.length = cts.length ∧ ns.length = cts.length := by
  rw [columnsOK_eq] at h
  obtain ⟨hn, hsets⟩ := Suite.columnsOK_length h
  exact ⟨hsets xs (List.mem_cons_self ..),
    hsets ys (List.mem_cons_of_mem _ (List.mem_cons_self ..)), hn⟩

/-- A selection proof was accepted for `ct` although `ct` encrypts neither
    zero nor one, and the hash that proof was compared with equals
    `forcedBit`. The random-oracle argument bounds the chance of this event.
    That argument is not formalised. -/
def ForgedSelection (key : Nat) (ct : Cipher) : Prop :=
  ¬ EncryptsBit key ct ∧ ∃ pin b, b.ct = ct ∧ bitOK pin key b = true ∧
    bitChallenge pin key b = forcedBit key ct (zeroCommit key b) (oneCommit key b)

/-- A share proof was accepted for the factor `d` although `d` is not honest,
    and the hash that proof was compared with equals `forcedChallenge`. The
    random-oracle argument bounds the chance of this event. That argument is
    not formalised. -/
def ForgedShare (e : Election) (close : Bytes) (i k : Nat) (ct : Cipher) (d : Nat) : Prop :=
  ¬ HonestShare e i ct d ∧ ∃ s, ShareProof e close i k ct d s ∧
    num (hash "share" (close ++ word i ++ word k ++ point (e.shareKey i) ++ ct.bytes ++ point d ++
      commitments g ct.a (e.shareKey i) d s)) % q =
      forcedChallenge g ct.a (e.shareKey i) d (commitments g ct.a (e.shareKey i) d s)

section
variable {pin : Bytes} {wanted : Option Json} {header : Json} {rows : List Json} {b : Board}
  {keys : List Bytes} {casts : List Admission}

/-- Every counted ciphertext carries a selection proof that `bitOK` accepted
    under the election key. -/
theorem counted_selected (h : Reached pin wanted header rows b keys casts) {k : Nat} {ct : Cipher}
    (hct : ct ∈ counted keys casts k) : Selected b.e.key ct := by
  obtain ⟨a, ha, hk⟩ := List.mem_filterMap.mp hct
  obtain ⟨voter, -, hlast⟩ := List.mem_filterMap.mp ha
  obtain ⟨-, c, hc, rfl⟩ := mem_ballotsOf.mp (List.mem_of_getLast? hlast)
  obtain ⟨-, ⟨packet, hpacket⟩, -⟩ := admission_checked h hc
  exact envelope_selected hpacket ct (List.mem_of_getElem? hk)

/-- Column `k` of the aggregate is the product of the counted ciphertexts of
    column `k`. Both components of that product pass `member`, because
    `bitOK` checked each factor with `Cipher.valid`. -/
theorem aggregate_counted (h : Reached pin wanted header rows b keys casts) {k : Nat}
    (hk : k < b.e.widths.sum) :
    b.aggregate[k]? = some (product (counted keys casts k)) ∧
      InGroup (product (counted keys casts k)) :=
  ⟨aggregate_column h hk,
    product_inGroup fun _ hct => valid_inGroup (counted_selected h hct).valid⟩

/-- The chain from an accepted record to one total.

    Take a board reached by accepted rows, two share sets that passed
    `decryption` against its aggregate for different guardians `i` and `j`,
    and totals that passed `columnsOK`. For every tally column `k` the two
    factors and the total exist, and:

    * every counted ciphertext of the column carries a selection proof that
      `bitOK` accepted under the election key,
    * each factor carries a share proof that `partialProof` accepted for the
      product of the counted ciphertexts, the close of this board and its
      guardian,
    * if the statements of those proofs hold, the total is the number of
      counted ciphertexts in the column that encrypt one.

    The statements are that every counted ciphertext encrypts zero or one and
    that both factors are honest. Special soundness and the unique-challenge
    form for each proof are `bitOK_sound`, `bitOK_forced`, `share_sound` and
    `share_forced`. The proofs named here are the ones the record carries.
    This theorem says only that such proofs exist. -/
theorem recount_sound (h : Reached pin wanted header rows b keys casts)
    {first second : Json} {i j : Nat} {xs ys totals : List Nat} (hij : i ≠ j)
    (hfirst : decryption b b.aggregate first = .ok (i, xs))
    (hsecond : decryption b b.aggregate second = .ok (j, ys))
    (hcheck : columnsOK (lastBallots keys casts).length (weight i j) (weight j i) b.aggregate
      xs ys totals = true)
    {k : Nat} (hk : k < b.e.widths.sum) :
    ∃ x y n, xs[k]? = some x ∧ ys[k]? = some y ∧ totals[k]? = some n ∧
      (∀ ct ∈ counted keys casts k, Selected b.e.key ct) ∧
      (∃ s, ShareProof b.e b.close i k (product (counted keys casts k)) x s) ∧
      (∃ s, ShareProof b.e b.close j k (product (counted keys casts k)) y s) ∧
      ((∀ ct ∈ counted keys casts k, EncryptsBit b.e.key ct) →
        HonestShare b.e i (product (counted keys casts k)) x →
        HonestShare b.e j (product (counted keys casts k)) y →
        n = ones b.e.key (counted keys casts k)) := by
  obtain ⟨hxl, hyl, hnl⟩ := columnsOK_length hcheck
  have hlen := aggregate_length h
  obtain ⟨hagg, -⟩ := aggregate_counted h hk
  have hx : xs[k]? = some xs[k] := List.getElem?_eq_getElem (by omega)
  have hy : ys[k]? = some ys[k] := List.getElem?_eq_getElem (by omega)
  have hn : totals[k]? = some totals[k] := List.getElem?_eq_getElem (by omega)
  obtain ⟨-, hi3, hxproofs⟩ := decryption_ok hfirst
  obtain ⟨-, hj3, hyproofs⟩ := decryption_ok hsecond
  obtain ⟨ct, s, hct, hs⟩ := hxproofs k _ hx
  obtain ⟨ct', s', hct', hs'⟩ := hyproofs k _ hy
  rw [hagg] at hct hct'
  cases hct
  cases hct'
  refine ⟨_, _, _, hx, hy, hn, fun _ hct => counted_selected h hct, ⟨s, hs⟩, ⟨s', hs'⟩, ?_⟩
  intro hbits hxs hys
  have := q_large
  exact sound_total h hcheck (by omega) (by omega) hij hk hbits hagg hx hy hn hxs hys

/-- The same chain with the failure cases named. For every tally column of an
    accepted record, the total is the number of counted ciphertexts that
    encrypt one, or one of three things happened: a counted ciphertext of the
    column has a forged selection proof, or one of the two factors has a
    forged share proof. In each of the three cases a hash computed for this
    record equals a value that the input of that hash fixes.

    This theorem does not say that the three cases are unlikely. That is the
    random-oracle argument, which is not formalised. -/
theorem recount_forced (h : Reached pin wanted header rows b keys casts)
    {first second : Json} {i j : Nat} {xs ys totals : List Nat} (hij : i ≠ j)
    (hfirst : decryption b b.aggregate first = .ok (i, xs))
    (hsecond : decryption b b.aggregate second = .ok (j, ys))
    (hcheck : columnsOK (lastBallots keys casts).length (weight i j) (weight j i) b.aggregate
      xs ys totals = true)
    {k : Nat} (hk : k < b.e.widths.sum) :
    ∃ x y n, xs[k]? = some x ∧ ys[k]? = some y ∧ totals[k]? = some n ∧
      (n = ones b.e.key (counted keys casts k) ∨
        (∃ ct ∈ counted keys casts k, ForgedSelection b.e.key ct) ∨
        ForgedShare b.e b.close i k (product (counted keys casts k)) x ∨
        ForgedShare b.e b.close j k (product (counted keys casts k)) y) := by
  obtain ⟨x, y, n, hx, hy, hn, hsel, ⟨s, hs⟩, ⟨s', hs'⟩, hsound⟩ :=
    recount_sound h hij hfirst hsecond hcheck hk
  obtain ⟨hkey, hslope⟩ := reached_members h
  obtain ⟨-, hin, -⟩ := aggregate_counted h hk
  refine ⟨x, y, n, hx, hy, hn, ?_⟩
  by_cases hbits : ∀ ct ∈ counted keys casts k, EncryptsBit b.e.key ct
  · by_cases hxs : HonestShare b.e i (product (counted keys casts k)) x
    · by_cases hys : HonestShare b.e j (product (counted keys casts k)) y
      · exact .inl (hsound hbits hxs hys)
      · exact .inr (.inr (.inr ⟨hys, s', hs', share_forced hkey hslope hin hs' hys⟩))
    · exact .inr (.inr (.inl ⟨hxs, s, hs, share_forced hkey hslope hin hs hxs⟩))
  · have hbad : ∃ ct, ct ∈ counted keys casts k ∧ ¬ EncryptsBit b.e.key ct :=
      Classical.byContradiction fun hno => hbits fun ct hct =>
        Classical.byContradiction fun hnot => hno ⟨ct, hct, hnot⟩
    obtain ⟨ct, hct, hnot⟩ := hbad
    obtain ⟨pin', bal, rfl, hbal⟩ := hsel _ hct
    exact .inr (.inl ⟨_, hct, hnot, pin', bal, rfl, hbal, bitOK_forced hkey hbal hnot⟩)

end

end SafeVote.Box
