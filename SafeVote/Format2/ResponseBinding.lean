import SafeVote.Format2.ContestProof
import SafeVote.Profile.ScalarSchedule

/-! # From nonce labels to returned integer proof responses

The simulator candidates are numbered before masking. Verify the response
at each original index and the multiplication used in the honest position.
These statements concern the Lean recurrence and make no timing claim. -/

namespace SafeVote.Format2.ContestProof
open Profile Scalar256.Schedule
open SimulationScan (Pair)
open ContestRandomness (Draw)

private theorem scan_set (raw : List Pair) (mark : Nat) (honest : Pair)
    (fits : raw.length ≤ 2^64) (valid : mark < raw.length) :
    SimulationScan.scan raw mark honest = raw.set mark honest := by
  rw [SimulationScan.scan_eq raw mark honest fits valid,
    List.set_eq_take_append_cons_drop, ite_eq_left valid]

/-- Changing just the candidate at the honest position cannot change
    either the commitment pass or the returned response list. -/
theorem proveFixed_ignores_candidate (challenge : Cipher → Nat → List Bytes → Scalar256)
    (key : Nat) (ct : Cipher) (bound mark : Nat) (nonce witness : Scalar256)
    (raw : List Pair) (replacement : Pair)
    (fits : raw.length ≤ 2^64) (valid : mark < raw.length) :
    proveFixed challenge key ct bound mark nonce witness (raw.set mark replacement) =
      proveFixed challenge key ct bound mark nonce witness raw := by
  have same (honest : Pair) :
      SimulationScan.scan (raw.set mark replacement) mark honest =
        SimulationScan.scan raw mark honest := by
    rw [scan_set _ _ _ (by simpa using fits) (by simpa using valid),
      scan_set _ _ _ fits valid, List.set_set]
  simp only [proveFixed, same]

/-- All other positions keep their own two labeled scalars. At the mark,
    the returned challenge and the fixed-width nonce determine the full
    multiplication schedule and the response for the labeled blinder. -/
def ResponseBinding (rs : List Response) (bound mark : Nat) (nonce blinder : Scalar256)
    (candidate : UInt64 → Pair) : Prop :=
  rs.length = bound + 1 ∧
  (∀ i : Nat, i ≤ bound → i ≠ mark →
    i.toUInt64.toNat = i ∧ rs[i]? = some (reveal (candidate i.toUInt64))) ∧
  ∃ c : Scalar256, (bits nonce).length = 256 ∧
    rs[mark]? = some ⟨c.val, (blinder.val + q - c.val * nonce.val % q) % q⟩ ∧
    ∀ n : Nat,
      let acc := ((bits nonce).take n).foldl (step c) Scalar256.zero
      acc.val = c.val * (nonce.val / 2 ^ (256 - n)) % q ∧
      rs[mark]? = some (reveal (c, blinder.sub (((bits nonce).drop n).foldl (step c) acc)))

private theorem returned {bound : Nat} {scope : Scope} {key : Nat}
    {d : Draw .int4096 bound} {rs : List Response}
    (done : prove scope key d = .ok rs) :
    ∃ c : Scalar256, rs =
      (d.raw.set d.mark (c, Scalar256.sub d.witness (c.mul d.nonce))).map reveal := by
  have made : proveFixed scope.fixedChallenge key (int4096.lifted key d.nonce.val d.mark)
      bound d.mark d.nonce d.witness d.raw = .ok rs := by
    rw [← liftedDraw_eq key d]
    exact done
  have fits : d.raw.length ≤ 2^64 := by rw [d.rawCount]; exact d.fits
  have valid : d.mark < d.raw.length := by rw [d.rawCount]; exact Nat.lt_succ_of_le d.mark_le
  unfold proveFixed at made
  cases made
  exact ⟨_, congrArg (List.map reveal) (scan_set d.raw d.mark _ fits valid)⟩

private theorem from_replacement {bound mark : Nat} {rs : List Response}
    (nonce witness c : Scalar256) (raw : List Pair) {blinder : Scalar256}
    {candidate : UInt64 → Pair} (fits : bound < 2^64) (valid : mark < raw.length)
    (count : raw.length = bound + 1)
    (labels : witness = blinder ∧ raw = SimulationScan.publicPairs candidate bound)
    (replaced : rs = (raw.set mark (c, witness.sub (c.mul nonce))).map reveal) :
    ResponseBinding rs bound mark nonce blinder candidate := by
  have atMark : rs[mark]? =
      some (reveal (c, blinder.sub (c.mul nonce))) := by
    rw [replaced, List.getElem?_map, List.getElem?_set, ite_eq_left rfl, ite_eq_left valid,
      labels.1]
    rfl
  refine ⟨by rw [replaced, List.length_map, List.length_set, count], ?_, c,
    bits_length nonce, ?_, ?_⟩
  · intro i inside other
    refine ⟨by rw [UInt64.toNat_ofNat', Nat.mod_eq_of_lt (Nat.lt_of_le_of_lt inside fits)], ?_⟩
    rw [replaced, List.getElem?_map, List.getElem?_set_ne other.symm, labels.2,
      SimulationScan.publicPairs, List.getElem?_map, List.getElem?_range (Nat.lt_succ_of_le inside)]
    rfl
  · rw [atMark, reveal, Scalar256.sub_val, Scalar256.mul_val]
  · intro n
    obtain ⟨value, rest⟩ := Scalar256.mul_prefix c nonce n
    exact ⟨value, by rw [rest, atMark]⟩

private theorem bind_responses {bound : Nat} {scope : Scope} {key : Nat}
    {d : Draw .int4096 bound} {rs : List Response}
    {blinder : Scalar256} {candidate : UInt64 → Pair}
    (labels : d.witness = blinder ∧ d.raw = SimulationScan.publicPairs candidate bound)
    (done : prove scope key d = .ok rs) :
    ResponseBinding rs bound d.mark d.nonce blinder candidate := by
  obtain ⟨c, replaced⟩ := returned done
  have valid : d.mark < d.raw.length := by rw [d.rawCount]; exact Nat.lt_succ_of_le d.mark_le
  exact from_replacement d.nonce d.witness c d.raw d.fits valid d.rawCount labels replaced

variable {ctx : Nonce.Context} {shape : ContestShape} {budget : ContestRandomness.Budget}
    {marks : List Nat} {contest : ContestRandomness.Contest .int4096 shape}

/-- A column in a successfully prepared contest uses its own encryption
    nonce and blinder. Its simulated answers keep the original branch
    numbers on both sides of the mark, without wrapping either index. -/
theorem selection_responses {j mark : Nat} (key : Nat)
    (ok : ContestRandomness.prepare .int4096 ctx shape budget marks = some contest)
    (atMark : marks[j]? = some mark) :
    ∃ (d : Draw .int4096 shape.bound) (rs : List Response),
      contest.columns[j]? = some d ∧ d.mark = mark ∧ j.toUInt64.toNat = j ∧
      prove ⟨ctx.ballot, shape.id, .selection j.toUInt64⟩ key d = .ok rs ∧
      ResponseBinding rs shape.bound mark (Nonce.derive .int4096 ctx (.enc j.toUInt64))
        (Nonce.derive .int4096 ctx (.selU j.toUInt64)) (fun i =>
          (Nonce.derive .int4096 ctx (.selC j.toUInt64 i),
           Nonce.derive .int4096 ctx (.selV j.toUInt64 i))) := by
  obtain ⟨d, found, marked, nonce, fits⟩ := ContestRandomness.prepare_column ok atMark
  let scope : Scope := ⟨ctx.ballot, shape.id, .selection j.toUInt64⟩
  obtain ⟨rs, made⟩ := d.prover_readyWith int4096 rfl scope.challenge key
  have done : prove scope key d = .ok rs := (prove_eq_reference scope key d).trans made
  refine ⟨d, rs, found, marked, ?_, done, ?_⟩
  · rw [UInt64.toNat_ofNat', Nat.mod_eq_of_lt fits]
  · rw [← marked, ← nonce]
    exact bind_responses ((ContestRandomness.prepare_labels ok).1 j d found) done

/-- The aggregate proof uses the original mark total and the reduced sum
    of the column nonces. The blinder and simulated answers use limit
    labels independent of any column index. -/
theorem limit_responses (key : Nat) {d : Draw .int4096 shape.votesAllowed}
    (ok : ContestRandomness.prepare .int4096 ctx shape budget marks = some contest)
    (found : contest.limit = some d) :
    d.mark = marks.sum ∧
    d.nonce.val = (contest.columns.map fun col => col.nonce.val).sum % q ∧
    ∃ rs, prove ⟨ctx.ballot, shape.id, .limit⟩ key d = .ok rs ∧
      ResponseBinding rs shape.votesAllowed marks.sum d.nonce
        (Nonce.derive .int4096 ctx .limU) (fun i =>
          (Nonce.derive .int4096 ctx (.limC i), Nonce.derive .int4096 ctx (.limV i))) := by
  obtain ⟨marked, nonce⟩ := (ContestRandomness.prepare_fields ok).2 d found
  let scope : Scope := ⟨ctx.ballot, shape.id, .limit⟩
  obtain ⟨rs, made⟩ := d.prover_readyWith int4096 rfl scope.challenge key
  have done : prove scope key d = .ok rs := (prove_eq_reference scope key d).trans made
  refine ⟨marked, nonce, rs, done, ?_⟩
  rw [← marked]
  exact bind_responses ((ContestRandomness.prepare_labels ok).2 d found) done

end SafeVote.Format2.ContestProof
