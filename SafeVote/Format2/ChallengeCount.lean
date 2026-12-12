import SafeVote.Format2.ReviewedSelection

/-! # Finite digest counts for false statements

The integer suite reduces a 32-byte SHA-256 output modulo q. Count the
possible output strings, not preimages of SHA-256. The fixed-query result is conditional on an explicit finite experiment.
The fresh-digest experiment gives each 32-byte answer equal weight after
every possible prior history. Neither assigns a distribution to SHA-256. -/
namespace SafeVote.Format2.ChallengeCount
open Profile

private theorem digits_unique {xs ys : List UInt8} (len : xs.length = ys.length)
    (same : Reduce256.value xs = Reduce256.value ys) : xs = ys := by
  induction xs generalizing ys with
  | nil => simpa using len.symm
  | cons x xs ih =>
    cases ys with
    | nil => cases len
    | cons y ys =>
      have width := Nat.succ.inj len
      rw [Reduce256.value, Reduce256.value] at same
      have top := congrArg (· / 256 ^ xs.length) same
      rw [Nat.add_comm, Nat.add_mul_div_right _ _ (Nat.pow_pos (by decide : 0 < 256)),
        Nat.div_eq_of_lt (Reduce256.value_lt xs), width,
        Nat.add_comm (y.toNat * _), Nat.add_mul_div_right _ _ (Nat.pow_pos (by decide : 0 < 256)),
        Nat.div_eq_of_lt (Reduce256.value_lt ys)] at top
      cases UInt8.toNat_inj.mp (Nat.add_left_cancel top)
      rw [width] at same
      exact congrArg (x :: ·) (ih width (Nat.add_left_cancel same))

private theorem num_lt {d : Bytes} (size : d.size = 32) : num d < 256 ^ 32 := by
  rw [Reduce256.num_value]
  have h := Reduce256.value_lt d.data.toList
  rwa [Array.length_toList, show d.data.size = 32 from size] at h

private theorem bytes_iff {d : Bytes} {x : Nat} (size : d.size = 32)
    (small : x < 256 ^ 32) : d = fixed 32 x ↔ num d = x := by
  constructor
  · rintro rfl
    exact num_fixed small
  · intro eq
    refine ByteArray.ext (Array.toList_inj.mp (digits_unique ?_ ?_))
    · rw [Array.length_toList, Array.length_toList]
      exact size.trans (fixed_size _ _).symm
    · rw [← Reduce256.num_value, ← Reduce256.num_value, num_fixed small, eq]

/-- The candidate digest strings for one fixed reduced challenge. -/
noncomputable def outputs (c : Nat) : List Bytes :=
  if c < 189 then [fixed 32 c, fixed 32 (q + c)] else [fixed 32 c]

private theorem values {x c : Nat} (lt : x < 256 ^ 32) :
    x % q = c ↔ x = c ∧ c < q ∨ x = q + c ∧ c < 189 := by
  have eq : 256 ^ 32 = q + 189 := by rw [q_value]
  have large : 189 < q := by rw [q_value]; decide
  by_cases h : x < q
  · rw [Nat.mod_eq_of_lt h]; omega
  · rw [Nat.mod_eq_sub_mod (Nat.le_of_not_lt h), Nat.mod_eq_of_lt (by omega)]
    omega

/-- Exact fibers of the reduction on all 32-byte strings, including leading
    zero bytes. In particular a uniform digest would not give uniform residues. -/
theorem outputs_exact {c : Nat} (valid : c < q) :
    (outputs c).Nodup ∧ (outputs c).length = (if c < 189 then 2 else 1) ∧
    ∀ d : Bytes, d ∈ outputs c ↔ d.size = 32 ∧ num d % q = c := by
  have low := Nat.lt_of_lt_of_le valid q_le_scalar
  have eq : 256 ^ 32 = q + 189 := by rw [q_value]
  unfold outputs
  split
  · rename_i h
    have high : q + c < 256 ^ 32 := by omega
    have ne : fixed 32 c ≠ fixed 32 (q + c) := by
      intro equal
      have := fixed_injective low high equal
      omega
    refine ⟨by simp [ne], rfl, ?_⟩
    intro d
    constructor
    · intro mem
      rcases List.mem_cons.mp mem with rfl | m
      · exact ⟨fixed_size _ _, by rw [num_fixed low, Nat.mod_eq_of_lt valid]⟩
      · cases List.mem_singleton.mp m
        exact ⟨fixed_size _ _, by rw [num_fixed high, values high]; exact .inr ⟨rfl, h⟩⟩
    · rintro ⟨size, hit⟩
      rw [List.mem_cons, List.mem_singleton, bytes_iff size low, bytes_iff size high]
      exact ((values (num_lt size)).mp hit).imp And.left And.left
  · rename_i h
    refine ⟨by simp, rfl, ?_⟩
    intro d
    rw [List.mem_singleton]
    constructor
    · rintro rfl
      exact ⟨fixed_size _ _, by rw [num_fixed low, Nat.mod_eq_of_lt valid]⟩
    · rintro ⟨size, hit⟩
      exact (bytes_iff size low).mpr
        (((values (num_lt size)).mp hit).resolve_right (fun hz => h hz.2)).1

/-- A verifier's actual digest belongs to the small set for this target.
    Both the input and target are fixed in the conclusion. -/
def Hit (input : Bytes) (target : Nat) : Prop :=
  target < q ∧ sha input ∈ outputs target

private theorem hit_of_challenge {input : Bytes} {target : Nat}
    (hit : int4096.challenge input = target) : Hit input target := by
  have valid : target < q := hit ▸ Nat.mod_lt (num (sha input)) q_pos
  exact ⟨valid, ((outputs_exact valid).2.2 _).mpr ⟨Log.sha_size _, hit⟩⟩

/-- Preserve the response array and its index in the original signed bytes.
    Only the ciphertext, key and reconstructed commitments set the target. -/
theorem selection {key j : Nat} {ballot : Digest} {contest : Cbor.Token}
    {raw : Bytes} {ct : Cipher}
    (forced : ContestProof.ForcedSelection key ballot contest raw j ct) :
    ∃ columns proofs limits text col proof rs,
      raw = Cbor.encode (.array [.text contest.val, .array columns, .array proofs,
        .array limits, text]) ∧
      columns[j]? = some col ∧ ContestProof.readColumn col = .ok ct ∧
      proofs[j]? = some proof ∧ ContestProof.readProof proof = .ok rs ∧
      ¬ int4096.EncryptsUpTo key ct 1 ∧
      let scope : ContestProof.Scope := ⟨ballot, contest, .selection j.toUInt64⟩
      let commits := int4096.branchCommits key ct.a ct.b rs
      Hit (scope.input ct 1 commits) (int4096.forcedLimit key ct commits) := by
  obtain ⟨cols, proofs, limits, text, col, proof, rs, bytes, column, parsed, slot, read,
    _, _, _, bad, _, hit⟩ := forced
  exact ⟨cols, proofs, limits, text, col, proof, rs, bytes, column, parsed, slot, read, bad,
    hit_of_challenge hit⟩

/-- The factor comes from the indicated guardian in the reported group,
    at exactly the checked column and with the registered share key. -/
theorem guardian {code root : Digest} {contest : Cbor.Token} {gi j : Nat}
    {keys : ElectionContext.Keys} {shares : List SumShares.Share} {ct : Cipher}
    (forced : SumShares.ForcedFactor code root contest gi j keys shares ct) :
    ∃ k : Nat, ∃ share key f,
      shares[k]? = some share ∧ share.2[j]? = some f ∧
      keys.shareBytes[share.1.toNat - 1]? = some key ∧
      ¬ int4096.SameLog g ct.a (num key) (num f.1) ∧
      let scope : SumShares.Scope := ⟨code, root, contest, gi.toUInt64, j.toUInt64, share.1⟩
      let commits := int4096.commitments g ct.a (num key) (num f.1) (SumShares.response f)
      Hit (scope.input key ct f.1 commits)
        (int4096.forcedChallenge g ct.a (num key) (num f.1) commits) := by
  obtain ⟨k, share, key, f, slot, cell, _, _, _, _, registered, _, bad, _, hit⟩ := forced
  exact ⟨k, share, key, f, slot, cell, registered, bad, hit_of_challenge hit⟩

variable {α β : Type}

open Classical in
/-- Occurrences in a finite experiment, counted with multiplicity. -/
noncomputable def occurrences (trials : List α) (event : α → Prop) : Nat :=
  trials.countP (fun x => decide (event x))

private theorem split_count {trials : List α} {event first rest : α → Prop}
    (covers : ∀ t ∈ trials, event t → first t ∨ rest t) :
    occurrences trials event ≤ occurrences trials first + occurrences trials rest := by
  induction trials with
  | nil => exact Nat.le_refl 0
  | cons t ts ih =>
    have top := covers t List.mem_cons_self
    have tail := ih (fun x h => covers x (List.mem_cons_of_mem _ h))
    simp only [occurrences, List.countP_cons, decide_eq_true_eq] at tail ⊢
    by_cases e : event t
    · rcases top e with yes | yes <;> simp [e, yes] <;> omega
    · simp [e]; omega

private theorem union_count {trials : List α} {event : α → Prop}
    (events : List β) (occurs : β → α → Prop) (cost : β → Nat)
    (covers : ∀ t ∈ trials, event t → ∃ a ∈ events, occurs a t)
    (bound : ∀ a ∈ events, occurrences trials (occurs a) ≤ cost a) :
    occurrences trials event ≤ (events.map cost).sum := by
  induction events generalizing event with
  | nil =>
    have none : ∀ t ∈ trials, ¬ event t := by simpa using covers
    rw [occurrences, List.countP_eq_zero.mpr (by simpa using none)]
    exact Nat.le_refl _
  | cons a more ih =>
    let later t := ∃ b ∈ more, occurs b t
    have split : ∀ t ∈ trials, event t → occurs a t ∨ later t := by
      intro t h e
      obtain ⟨b, mem, hit⟩ := covers t h e
      rcases List.mem_cons.mp mem with rfl | m
      · exact .inl hit
      · exact .inr ⟨b, m, hit⟩
    exact Nat.le_trans (split_count split)
      (Nat.add_le_add (bound a List.mem_cons_self) (ih (event := later)
        (fun _ _ h => h) (fun b h => bound b (List.mem_cons_of_mem _ h))))


/-- Count hits on a predetermined list of input/target pairs. No independence
    across queries is needed. Repeated pairs may overcount. The experiment
    must cover every bad trial and bound the multiplicity of each possible
    output for each fixed input, including the second digest for low targets. -/
theorem finite_bound (trials : List α) (draw : α → Bytes → Bytes)
    (queries : List (Bytes × Nat)) (event : α → Prop) (k : Nat)
    (targets : ∀ a ∈ queries, a.2 < q)
    (width : ∀ t ∈ trials, ∀ a ∈ queries, (draw t a.1).size = 32)
    (multiplicity : ∀ a ∈ queries, ∀ d : Bytes, d.size = 32 →
      occurrences trials (fun t => draw t a.1 = d) ≤ k)
    (covers : ∀ t ∈ trials, event t →
      ∃ a ∈ queries, num (draw t a.1) % q = a.2) :
    occurrences trials event ≤
      (queries.length + queries.countP (fun a => decide (a.2 < 189))) * k := by
  let cost (a : Bytes × Nat) := (if a.2 < 189 then 2 else 1) * k
  have size : (queries.map cost).sum =
      (queries.length + queries.countP (fun a => decide (a.2 < 189))) * k := by
    clear targets width multiplicity covers
    induction queries with
    | nil => simp
    | cons a more ih =>
      rw [List.map_cons, List.sum_cons, ih, List.length_cons, List.countP_cons]
      simp only [cost, decide_eq_true_eq, Nat.add_mul]
      split <;> simp_all only [Nat.add_mul, Nat.one_mul, Nat.zero_mul] <;> omega
  rw [← size]
  apply union_count queries (fun a t => num (draw t a.1) % q = a.2) cost covers
  intro a ha
  obtain ⟨_, length, spec⟩ := outputs_exact (targets a ha)
  have bound := union_count (trials := trials) (event := fun t => num (draw t a.1) % q = a.2)
    (outputs a.2) (fun d t => draw t a.1 = d) (fun _ => k)
    (fun t ht h => ⟨_, (spec _).mpr ⟨width t ht a ha, h⟩, rfl⟩)
    (fun d hd => multiplicity a ha d ((spec d).mp hd).1)
  simpa [cost, List.map_const', length] using bound

/-- A fraction bound expressed by cross multiplication. The finite space
    must contain k copies of each possible digest per listed input. This
    hypothesis is not supplied by the signature or verification theorems.
    The query list is fixed across trials, not chosen after seeing a draw. -/
theorem uniform_bound (trials : List α) (draw : α → Bytes → Bytes)
    (queries : List (Bytes × Nat)) (event : α → Prop) (k : Nat)
    (space : trials.length = k * 2^256)
    (targets : ∀ a ∈ queries, a.2 < q)
    (width : ∀ t ∈ trials, ∀ a ∈ queries, (draw t a.1).size = 32)
    (uniform : ∀ a ∈ queries, ∀ d : Bytes, d.size = 32 →
      occurrences trials (fun t => draw t a.1 = d) = k)
    (covers : ∀ t ∈ trials, event t →
      ∃ a ∈ queries, num (draw t a.1) % q = a.2) :
    occurrences trials event * 2^256 ≤
      (queries.length + queries.countP (fun a => decide (a.2 < 189))) * trials.length := by
  rw [space, ← Nat.mul_assoc]
  exact Nat.mul_le_mul_right _ (finite_bound trials draw queries event k targets width
    (fun a ha d hd => Nat.le_of_eq (uniform a ha d hd)) covers)


/-- The finite sample space of one fresh 32-byte digest, with every string
    given the same mass. This enumeration is mathematical, never executed. -/
noncomputable def digests : List Bytes := (List.range (256 ^ 32)).map (fixed 32)

private theorem digest_count : digests.length = 2^256 := by
  simp only [digests, List.length_map, List.length_range]

private theorem digest_nodup : digests.Nodup := by
  apply List.pairwise_map.mpr
  exact List.nodup_range.imp_of_mem fun ma mb ne h =>
    ne (fixed_injective (List.mem_range.mp ma) (List.mem_range.mp mb) h)

private theorem mem_digests {d : Bytes} : d ∈ digests ↔ d.size = 32 := by
  constructor
  · intro h
    obtain ⟨x, _, rfl⟩ := List.mem_map.mp h
    exact fixed_size _ _
  · intro size
    have small := num_lt size
    exact List.mem_map.mpr ⟨num d, List.mem_range.mpr small,
      ((bytes_iff size small).mpr rfl).symm⟩

private theorem hit_count (c : Fin q) :
    digests.countP (fun d => num d % q == c.val) = (if c.val < 189 then 2 else 1) := by
  obtain ⟨unique, size, spec⟩ := outputs_exact c.isLt
  rw [List.countP_eq_length_filter, ← size]
  apply List.Perm.length_eq
  apply (List.perm_ext_iff_of_nodup (List.Pairwise.filter _ digest_nodup) unique).2
  intro d
  simp only [List.mem_filter, mem_digests, beq_iff_eq, spec]

/-- Exact one-query probability under a uniform fresh digest. The 189
    low residues have one additional preimage under reduction modulo q. -/
theorem fresh_probability (c : Fin q) :
    (digests.countP (fun d => num d % q == c.val) : Rat) / digests.length =
      (if c.val < 189 then 2 else 1) / (2^256 : Nat) := by
  rw [hit_count, digest_count]
  split <;> rfl

/-- Equiprobable transcripts of n fresh answers, most recent first.
    Each extension ranges over the entire digest space after *each* history. -/
noncomputable def freshTranscripts : Nat → List (List Bytes)
  | 0 => [[]]
  | n + 1 => (freshTranscripts n).flatMap fun past => digests.map (· :: past)

theorem transcript_count (n : Nat) : (freshTranscripts n).length = (2^256)^n := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [Nat.pow_succ _ n]
    simp only [freshTranscripts, List.length_flatMap, List.length_map, List.map_const',
      List.sum_replicate_nat, digest_count, ih]

/-- The next target is a function only of the answers already returned. -/
def adaptiveHit (target : List Bytes → Fin q) : List Bytes → Bool
  | [] => false
  | d :: past => adaptiveHit target past || (num d % q == (target past).val)

private theorem extend_count (target : List Bytes → Fin q) (histories : List (List Bytes)) :
    (histories.flatMap fun past => digests.map (· :: past)).countP (adaptiveHit target) ≤
      histories.countP (adaptiveHit target) * 2^256 + histories.length * 2 := by
  induction histories with
  | nil => simp
  | cons past histories ih =>
    simp only [List.flatMap_cons, List.countP_append, List.countP_map, List.countP_cons,
      List.length_cons, Nat.add_mul, Nat.succ_mul]
    cases old : adaptiveHit target past
    · have one := hit_count (target past)
      simp only [Function.comp_def, adaptiveHit, old, Bool.false_or, one]
      split <;> omega
    · simp only [Function.comp_def, adaptiveHit, old, Bool.true_or, List.countP_true,
        digest_count, ite_true, Nat.one_mul]
      omega

/-- Any target chosen before each fresh response, including as a function of
    all earlier responses, has hit probability at most 2n / 2^256. Written
    as exact counts so that comparisons require no rounding. -/
theorem adaptive_count_bound (target : List Bytes → Fin q) (n : Nat) :
    (freshTranscripts n).countP (adaptiveHit target) * 2^256 ≤
      2 * n * (freshTranscripts n).length := by
  induction n with
  | zero => simp [freshTranscripts, adaptiveHit]
  | succ n ih =>
    have step := Nat.mul_le_mul_right (2^256) (extend_count target (freshTranscripts n))
    apply Nat.le_trans step
    rw [Nat.add_mul]
    calc
      _ ≤ (2 * n * (freshTranscripts n).length) * 2^256 +
          (freshTranscripts n).length * 2 * 2^256 :=
        Nat.add_le_add_right (Nat.mul_le_mul_right _ ih) _
      _ = _ := by
        rw [transcript_count n, transcript_count (n+1), Nat.pow_succ _ n,
          Nat.mul_succ 2 n, Nat.add_mul]
        ac_rfl

/-- Relative frequency in the explicit finite uniform experiment. Its
    denominator is positive even when no queries are made (one empty run). -/
noncomputable def freshProbability (n : Nat) (event : List Bytes → Bool) : Rat :=
  ((freshTranscripts n).countP event : Rat) / (freshTranscripts n).length

/-- A bad event may include additional conditions. Coverage by a forced hit
    suffices; the target of the next query must be set before its response. -/
theorem adaptive_probability (n : Nat) (target : List Bytes → Fin q) (event : List Bytes → Bool)
    (covered : ∀ t ∈ freshTranscripts n, event t = true → adaptiveHit target t = true) :
    freshProbability n event ≤ (2 * n : Nat) / (2^256 : Nat) := by
  have mono (ts : List (List Bytes)) (h : ∀ t ∈ ts, event t → adaptiveHit target t) :
      ts.countP event ≤ ts.countP (adaptiveHit target) := by
    induction ts with
    | nil => exact Nat.le_refl _
    | cons t ts ih =>
      have top := h t List.mem_cons_self
      have tail := ih (fun x hx => h x (List.mem_cons_of_mem _ hx))
      simp only [List.countP_cons]
      cases a : event t <;> cases b : adaptiveHit target t <;> simp_all <;> omega
  have count := Nat.le_trans (Nat.mul_le_mul_right (2^256) (mono _ covered))
    (adaptive_count_bound target n)
  have population : 0 < ((freshTranscripts n).length : Rat) :=
    Rat.natCast_pos.mpr (by rw [transcript_count]; exact Nat.pow_pos (by decide))
  have domain : 0 < ((2^256 : Nat) : Rat) := Rat.natCast_pos.mpr (by decide)
  unfold freshProbability
  apply Rat.le_of_mul_le_mul_right _ domain
  apply Rat.le_of_mul_le_mul_right _ population
  rw [Rat.mul_assoc, Rat.mul_comm (((2^256 : Nat) : Rat)) _, ← Rat.mul_assoc,
    Rat.div_mul_cancel (Rat.ne_of_gt population), Rat.div_mul_cancel (Rat.ne_of_gt domain),
    ← Rat.natCast_mul, ← Rat.natCast_mul]
  exact Rat.natCast_le_natCast.mpr count

/-- Bridge from the exact `Hit` returned by `guardian` and `selection`. To
    use the finite experiment for a concrete verifier trace, identify the
    fresh query's prior history, its already fixed input and target, and its
    answer. Reusing a cached answer is not an additional fresh draw. -/
theorem adaptive_of_recorded_hit (query : List Bytes → Bytes × Fin q) (past later : List Bytes)
    {input : Bytes} {c : Fin q} (atQuery : query past = (input, c)) (hit : Hit input c.val) :
    adaptiveHit (fun history => (query history).2) (later ++ sha input :: past) = true := by
  have reduced := ((outputs_exact c.isLt).2.2 _).mp hit.2
  induction later with
  | nil => simp [adaptiveHit, atQuery, reduced.2]
  | cons d ds ih => simp [adaptiveHit, ih]

/-- The enforced guardian transcript layout determines the forced target even
    when an adversary asks for the same bytes again after seeing their digest. -/
theorem guardian_target_of_repeat {s t : SumShares.Scope} {k k' f f' u u' : Bytes}
    {a b : Cipher} (ha : int4096.InGroup a) (hb : int4096.InGroup b)
    (size : (Cbor.encode (s.fields k a f u)).size < 2^64)
    (same : s.input k a f u = t.input k' b f' u') :
    int4096.forcedChallenge g a.a (num k) (num f) u =
      int4096.forcedChallenge g b.a (num k') (num f') u' := by
  obtain ⟨_, rfl, rfl, rfl, rfl⟩ := SumShares.Scope.input_fixes ha hb size same
  rfl

/-- Selection input equality fixes its ciphertext and reconstructed
    commitments. Its joint key is authenticated separately by the election. -/
theorem selection_target_of_repeat (key : Nat) {s t : ContestProof.Scope} {a b : Cipher}
    {u v : List Bytes} (ha : a.a < p ∧ a.b < p) (hb : b.a < p ∧ b.b < p)
    (size : (Cbor.encode (s.fields a 1 u)).size < 2^64)
    (same : s.input a 1 u = t.input b 1 v) :
    int4096.forcedLimit key a u = int4096.forcedLimit key b v := by
  obtain ⟨_, rfl, _, rfl⟩ := ContestProof.Scope.input_fixes ha hb size same
  rfl

/-- A table records the query and assigned digest at each first query, with
    its target fixed before the response. Subsequent lookups reuse an entry. -/
def assignments (query : List Bytes → Bytes × Fin q) : List Bytes → List ((Bytes × Fin q) × Bytes)
  | [] => []
  | d :: past => (query past, d) :: assignments query past

/-- Returning a cached digest under its original target can only reproduce
    a hit already charged at its first assignment. -/
theorem cached_hit {query : List Bytes → Bytes × Fin q} {input d : Bytes} {c : Fin q}
    {answers : List Bytes} (lookup : ((input, c), d) ∈ assignments query answers)
    (hit : num d % q = c.val) : adaptiveHit (fun h => (query h).2) answers = true := by
  induction answers with
  | nil => simp [assignments] at lookup
  | cons a past ih =>
    rcases List.mem_cons.mp lookup with h | h
    · have target := congrArg (fun (p : (Bytes × Fin q) × Bytes) => p.1.2) h
      have value := congrArg Prod.snd h
      simp only at target value
      simp [adaptiveHit, ← value, ← target, hit]
    · simp [adaptiveHit, ih h]

/-- Distinct input bytes assigned the same digest produce a duplicate among
    the fresh answers. Looking up the same entry twice imposes no such event. -/
theorem assigned_collision {query : List Bytes → Bytes × Fin q} {x y d : Bytes} {c e : Fin q}
    {answers : List Bytes} (hx : ((x,c),d) ∈ assignments query answers)
    (hy : ((y,e),d) ∈ assignments query answers) (different : x ≠ y) : ¬answers.Nodup := by
  have occurs {entry : (Bytes × Fin q) × Bytes} {xs : List Bytes}
      (h : entry ∈ assignments query xs) : entry.2 ∈ xs := by
    induction xs with
    | nil => simp [assignments] at h
    | cons a past ih =>
      rcases List.mem_cons.mp h with rfl | h
      · exact List.mem_cons_self
      · exact List.mem_cons_of_mem _ (ih h)
  induction answers with
  | nil => simp [assignments] at hx
  | cons a past ih =>
    intro nodup
    obtain ⟨fresh, tail⟩ := List.nodup_cons.mp nodup
    rcases List.mem_cons.mp hx with first | old <;> rcases List.mem_cons.mp hy with other | prior
    · exact different (congrArg (fun (p : (Bytes × Fin q) × Bytes) => p.1.1)
        (first.trans other.symm))
    · exact fresh ((show d = a from congrArg Prod.snd first) ▸ (show d ∈ past from occurs prior))
    · exact fresh ((show d = a from congrArg Prod.snd other) ▸ (show d ∈ past from occurs old))
    · exact ih old prior tail

private theorem earlier_count (past : List Bytes) :
    digests.countP (fun d => decide (d ∈ past)) ≤ past.length := by
  have bound := union_count (trials := digests) (event := fun d => d ∈ past)
    past (fun x d => d = x) (fun _ => 1)
    (fun d _ h => ⟨d, h, rfl⟩) (fun x _ => by
      have equal : occurrences digests (· = x) = digests.count x :=
        List.countP_congr (fun _ _ => by simp only [decide_eq_true_eq, beq_iff_eq])
      rw [equal]
      exact List.nodup_iff_count.mp digest_nodup x)
  rw [List.map_const', List.sum_replicate_nat, Nat.mul_one] at bound
  have equal : digests.countP (fun d => decide (d ∈ past)) =
      occurrences digests (fun d => d ∈ past) :=
    List.countP_congr (fun _ _ => by simp only [decide_eq_true_eq])
  exact equal ▸ bound

private theorem transcript_length {n : Nat} {answers : List Bytes}
    (h : answers ∈ freshTranscripts n) : answers.length = n := by
  induction n generalizing answers with
  | zero => simpa [freshTranscripts] using h
  | succ n ih =>
    obtain ⟨past, mem, member⟩ := List.mem_flatMap.mp h
    obtain ⟨d, _, rfl⟩ := List.mem_map.mp member
    simp [ih mem]

private theorem duplicate_step (n : Nat) (histories : List (List Bytes))
    (len : ∀ past ∈ histories, past.length = n) :
    (histories.flatMap fun past => digests.map (· :: past)).countP (fun ds => decide (¬ ds.Nodup)) ≤
      histories.countP (fun ds => decide (¬ ds.Nodup)) * 2^256 + histories.length * n := by
  induction histories with
  | nil => simp
  | cons past rest ih =>
    have lower := ih (fun p m => len p (List.mem_cons_of_mem _ m))
    have width := len past List.mem_cons_self
    simp only [List.flatMap_cons, List.countP_append, List.countP_map, List.countP_cons,
      List.length_cons, Nat.add_mul, Nat.succ_mul, decide_eq_true_eq]
    by_cases h : past.Nodup
    · have counts := earlier_count past
      simp only [Function.comp_def, List.nodup_cons, h, and_true, Decidable.not_not, not_true_eq_false,
        ite_false, Nat.zero_mul]
      omega
    · simp only [Function.comp_def, List.nodup_cons, h, and_false, not_false_eq_true,
        decide_true, List.countP_true, digest_count, ite_true, Nat.one_mul]
      omega

/-- Number of unordered pairs among n fresh queries. -/
def pairs : Nat → Nat
  | 0 => 0
  | n + 1 => pairs n + n

theorem twice_pairs (n : Nat) : 2 * pairs n = n * (n - 1) := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [pairs, Nat.mul_add, ih]
    cases n with
    | zero => rfl
    | succ n => simp only [Nat.add_sub_cancel, Nat.mul_succ, Nat.succ_mul]; omega

/-- Birthday union bound on the actual full 32-byte outputs, before reduction. -/
theorem duplicate_count_bound (n : Nat) :
    (freshTranscripts n).countP (fun ds => decide (¬ ds.Nodup)) * 2^256 ≤
      pairs n * (freshTranscripts n).length := by
  induction n with
  | zero => simp [freshTranscripts, pairs]
  | succ n ih =>
    have step := Nat.mul_le_mul_right (2^256)
      (duplicate_step n (freshTranscripts n) (fun _ h => transcript_length h))
    apply Nat.le_trans step
    rw [Nat.add_mul]
    calc
      _ ≤ (pairs n * (freshTranscripts n).length) * 2^256 +
          (freshTranscripts n).length * n * 2^256 :=
        Nat.add_le_add_right (Nat.mul_le_mul_right _ ih) _
      _ = _ := by rw [pairs, transcript_count n, transcript_count (n+1), Nat.pow_succ _ n, Nat.add_mul]; ac_rfl

/-- A bad trace exhibits either a forced target hit on an assigned entry
    (possibly reached by a later lookup), or two distinct input strings
    assigned the very same digest. Only first assignments consume a draw.
    Choosing a new target after seeing a cached digest does not satisfy
    the lookup premise. Hashes outside this table are outside the bound. -/
theorem memoized_count_bound (n : Nat) (query : List Bytes → Bytes × Fin q)
    (event : List Bytes → Prop)
    (covers : ∀ t ∈ freshTranscripts n, event t →
      (∃ x c d, ((x,c),d) ∈ assignments query t ∧ num d % q = c.val) ∨
      (∃ x y c e d, x ≠ y ∧ ((x,c),d) ∈ assignments query t ∧ ((y,e),d) ∈ assignments query t)) :
    occurrences (freshTranscripts n) event * 2^256 ≤
      (2*n + pairs n) * (freshTranscripts n).length := by
  let target := fun h => (query h).2
  have covered := split_count (trials := freshTranscripts n) (event := event)
    (first := fun t => adaptiveHit target t = true) (rest := fun t => ¬t.Nodup)
    (fun t mem bad => by
      obtain ⟨_, _, _, lookup, hit⟩ | ⟨_, _, _, _, _, diff, a, b⟩ := covers t mem bad
      · exact .inl (cached_hit lookup hit)
      · exact .inr (assigned_collision a b diff))
  have hits : occurrences (freshTranscripts n) (fun t => adaptiveHit target t = true) =
      (freshTranscripts n).countP (adaptiveHit target) :=
    List.countP_congr (fun _ _ => by simp only [decide_eq_true_eq])
  have collisions : occurrences (freshTranscripts n) (fun t => ¬t.Nodup) =
      (freshTranscripts n).countP (fun t => decide (¬t.Nodup)) :=
    List.countP_congr (fun _ _ => by simp only [decide_eq_true_eq])
  rw [hits, collisions] at covered
  calc
    _ ≤ _ := Nat.mul_le_mul_right (2^256) covered
    _ ≤ _ := by rw [Nat.add_mul, Nat.add_mul]; exact Nat.add_le_add
                  (adaptive_count_bound target n) (duplicate_count_bound n)

end SafeVote.Format2.ChallengeCount
