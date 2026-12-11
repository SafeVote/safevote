import SafeVote.Format2.OracleExperiment

open SafeVote SafeVote.Format2 SafeVote.Profile ChallengeCount

-- The largest digest is the second representative of 188. There is no
-- second representative of 189, even though both are small residues.
example : outputs 188 = [fixed 32 188, fixed 32 (2^256 - 1)] ∧
    outputs 189 = [fixed 32 189] := by
  rw [outputs, outputs, q_value]
  exact ⟨rfl, rfl⟩

-- One fixed input with two different targets. No independence between
-- the two queries is assumed. Their combined budget is three digests.
example {α : Type} (trials : List α) (draw : α → Bytes → Bytes)
    (input : Bytes) (k : Nat) (space : trials.length = k * 2^256)
    (width : ∀ t ∈ trials, (draw t input).size = 32)
    (uniform : ∀ d : Bytes, d.size = 32 →
      occurrences trials (fun t => draw t input = d) = k) :
    occurrences trials (fun t => num (draw t input) % q = 188 ∨
      num (draw t input) % q = 189) * 2^256 ≤ 3 * trials.length := by
  apply uniform_bound trials draw [(input, 188), (input, 189)] _ k space
  · simp [q_value]
  · intro t ht a ha
    simp only [List.mem_cons, List.not_mem_nil, or_false] at ha
    rcases ha with rfl | rfl <;> exact width t ht
  · intro a ha
    simp only [List.mem_cons, List.not_mem_nil, or_false] at ha
    rcases ha with rfl | rfl <;> exact uniform
  · intro t _ bad
    rcases bad with left | right
    · exact ⟨(input, 188), List.mem_cons_self, left⟩
    · exact ⟨(input, 189), List.mem_cons_of_mem _ List.mem_cons_self, right⟩

-- Exact rational probabilities on the actual 32-byte digest space. These
-- boundary cases would disagree with a uniform-residue approximation.
example : (digests.countP (fun d => num d % q == 188) : Rat) / digests.length =
    2 / (2^256 : Nat) := by
  exact fresh_probability ⟨188, by rw [q_value]; decide⟩

example : (digests.countP (fun d => num d % q == 189) : Rat) / digests.length =
    1 / (2^256 : Nat) := by
  exact fresh_probability ⟨189, by rw [q_value]; decide⟩

-- The second target changes after seeing the first answer. With a first
-- answer of zero only the target 188 can produce a hit on the second draw.
private def nextTarget : List Bytes → Fin q
  | d :: _ => if num d == 0 then ⟨188, by rw [q_value]; decide⟩ else ⟨189, by rw [q_value]; decide⟩
  | [] => ⟨189, by rw [q_value]; decide⟩

example : adaptiveHit nextTarget [fixed 32 188, fixed 32 0] = true ∧
    adaptiveHit nextTarget [fixed 32 189, fixed 32 0] = false := by
  simp only [adaptiveHit, nextTarget, num_fixed (show 0 < 256^32 by decide),
    num_fixed (show 188 < 256^32 by decide), num_fixed (show 189 < 256^32 by decide), q_value]
  decide

example : freshProbability 2 (adaptiveHit nextTarget) ≤ 4 / (2^256 : Nat) :=
  adaptive_probability 2 nextTarget _ (fun _ _ h => h)

-- Using a longer query at each first assignment lets us test a cache lookup
-- after a second query and a collision between the two distinct inputs.
private def longer (past : List Bytes) := zeros past.length

private theorem shorter {past : List Bytes} {x : Bytes}
    (m : x ∈ (oracleEntries longer past).map Prod.fst) : x.size < past.length := by
  induction past with
  | nil => cases m
  | cons d ds ih =>
    rcases List.mem_cons.mp m with rfl | mem
    · simp [longer, zeros, ByteArray.size]
    · exact Nat.lt_trans (ih mem) (Nat.lt_succ_self _)

private def schedule : FirstQueries := ⟨longer, fun ds mem => by
  have bad := shorter mem
  simp [longer, zeros, ByteArray.size] at bad⟩

example (first second : Bytes) : oracle schedule [second,first] (longer []) = some first :=
  oracle_preserves schedule (oracle_first schedule [] first) second

example (d : Bytes) (key : Nat) : OracleBad key schedule [d,d] := by
  refine .inr ⟨longer [], longer [d], d, ?_, oracle_preserves schedule (oracle_first schedule [] d) d,
    oracle_first schedule [d] d⟩
  intro h
  have sizes := congrArg ByteArray.size h
  simp [longer, zeros, ByteArray.size] at sizes
