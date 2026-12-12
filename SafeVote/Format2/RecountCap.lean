import SafeVote.Format2.ReviewedSelection

/-! # The contest-wide limit of a counted binary ballot
The selection checks cover individual bits. When the declared limit is
stricter than the width, acceptance also checks the one aggregate proof
encoded in the original signed part. -/
namespace SafeVote.Format2
open Cbor Profile

namespace ContestProof

/-- Raw aggregate proof and the exact sv2/limit preimage of a false
    statement. The commitments are recomputed from its decoded responses. -/
def ForcedAggregate (key : Nat) (ballot : Digest) (contest : Token)
    (raw : Bytes) (row : List Cipher) (limit : Nat) : Prop :=
  ∃ cols proofs branches rs,
    raw = encode (.array [.text contest.val, .array cols, .array proofs,
      .array [.array branches], .array []]) ∧
    cols.mapM readColumn = .ok row ∧ readProof (.array branches) = .ok rs ∧
    limit < 2^64 ∧ rs.length = limit + 1 ∧ (∀ r ∈ rs, r.valid = true) ∧
    ¬ int4096.EncryptsUpTo key (int4096.product row) limit ∧
    let ct := int4096.product row
    let scope : Scope := ⟨ballot, contest, .limit⟩
    let commits := int4096.branchCommits key ct.a ct.b rs
    let challenge := num (sha (scope.input ct limit.toUInt64 commits)) % q
    (rs.map (·.c)).sum % q = challenge ∧ challenge = int4096.forcedLimit key ct commits

/-- The counted shape may differ from the original one. If the proof is
    present, both successful inspections of its bytes recover the same
    branch count. If absent, the public width itself bounds the sum. -/
theorem cap_or_forced {s current : ContestShape} {budget : ContestRandomness.Budget}
    {ballot expected : Digest} {key : Nat} {raw : Bytes} {row : List Cipher}
    (verified : verify s budget ballot key expected raw = .ok ())
    (read : SumAggregate.read current raw = .ok row) (binary : current.bound = 1)
    (unranked : current.ranked = false) (hk : member key = true) (width : current.columns < 2^64)
    (limitFits : current.votesAllowed < 2^64) (bits : ∀ ct ∈ row, int4096.EncryptsBit key ct) :
    int4096.ones key row ≤ current.votesAllowed ∨
    ForcedAggregate key ballot s.id raw row current.votesAllowed := by
  have len := (SumAggregate.read_ok read).1
  by_cases fits : current.columns ≤ current.votesAllowed
  · exact .inl (Nat.le_trans List.countP_le_length (len ▸ fits))
  obtain ⟨size, _, part, bytes, old, checked⟩ := verify_bound verified
  obtain ⟨cols, proofs, limit, text, rfl, _, _⟩ := BallotPart.inspect_ok old
  have decoded := Cbor.decode_encode (limits := ⟨16, BallotPart.maxBytes⟩) (by decide)
    (BallotPart.inspect_bounds old).1 (by rwa [← bytes])
  unfold SumAggregate.read at read
  iterate 3 obtain ⟨_, _, read⟩ := Checked.bind_ok.mp read
  rw [bytes, decoded] at read
  obtain ⟨_, new, mapped⟩ := Checked.bind_ok.mp read
  cases limit with
  | array limits =>
    cases text with
    | array tail =>
      cases tail with
      | nil =>
        obtain noProof | ⟨branches, rfl, widthNew⟩ := BallotPart.inspect_limit new
        · simp [unranked, binary, fits] at noProof
        have widthOld := BallotPart.inspect_limit old
        simp only [List.cons_ne_nil, false_and, false_or, List.cons.injEq, Value.array.injEq,
          and_true, exists_eq_left'] at widthOld
        have equal : s.votesAllowed = current.votesAllowed := by omega
        have mapped : cols.mapM readColumn = .ok row := mapped
        obtain ⟨cs, original, checked⟩ := Checked.bind_ok.mp checked
        cases Except.ok.inj (mapped.symm.trans original)
        obtain ⟨_, _, checked⟩ := Checked.bind_ok.mp checked
        obtain ⟨sums, parsed, checked⟩ := Checked.bind_ok.mp checked
        have atProof := (traversal parsed).2 (i := 0) (by rfl)
        obtain ⟨rs, atRs, readRs⟩ := atProof
        obtain ⟨_, _, loop⟩ := Checked.bind_ok.mp checked
        obtain ⟨u, loop, _⟩ := Checked.bind_ok.mp loop
        cases u
        let scope : Scope := ⟨ballot, s.id, .limit⟩
        have passed : int4096.limitOKWith scope.challenge key (int4096.product row) s.votesAllowed rs = true :=
          loop_checked (why := "proof.limit") (xs := sums)
            (fun proof => PublicLimit.check scope.challenge key (int4096.product row) s.votesAllowed proof)
            loop rs (List.mem_of_getElem? atRs)
        rw [equal] at passed
        by_cases good : int4096.EncryptsUpTo key (int4096.product row) current.votesAllowed
        · have small : row.length < q := len ▸ Nat.lt_trans width (by rw [q_value]; decide)
          exact .inl (int4096_laws.limit_selections hk small bits good)
        · have grp : int4096.InGroup (int4096.product row) := int4096_laws.product_inGroup fun ct mem => by
            obtain ⟨j, atCt⟩ := List.mem_iff_getElem?.mp mem
            have hj := (List.getElem?_eq_some_iff.mp atCt).choose
            rw [(traversal mapped).1] at hj
            obtain ⟨_, atVal, readVal⟩ := (traversal mapped).2 (List.getElem?_eq_getElem hj)
            cases Option.some.inj (atCt.symm.trans atVal)
            exact member_column readVal
          obtain ⟨_, length, valid, sum⟩ := Suite.limitOKWith_iff.mp passed
          exact .inr ⟨cols, proofs, branches, rs, bytes, mapped, readRs, limitFits, length, valid, good,
            sum, Scope.forced hk grp passed good⟩
      | cons => cases (show (Except.error "ballot.shape" : Check Unit) = .ok () from checked)
    | _ => cases (show (Except.error "ballot.shape" : Check Unit) = .ok () from checked)
  | _ => cases (show (Except.error "ballot.shape" : Check Unit) = .ok () from checked)

end ContestProof

private theorem bits_or_hit {row : List Cipher} {shape : ContestShape} {totals : List Nat}
    {key : Nat} {hit : Nat → Cipher → Prop}
    (width : row.length = shape.columns) (totalsWidth : totals.length = shape.columns)
    (each : ∀ {j n ct}, totals[j]? = some n → row[j]? = some ct →
      int4096.EncryptsUpTo key ct 1 ∨ hit j ct) :
    (∀ ct ∈ row, int4096.EncryptsBit key ct) ∨ ∃ j ct, row[j]? = some ct ∧ hit j ct := by
  by_cases bad : ∃ j ct, row[j]? = some ct ∧ hit j ct
  · exact .inr bad
  left
  intro ct found
  obtain ⟨j, slot⟩ := List.mem_iff_getElem?.mp found
  have small := (List.getElem?_eq_some_iff.mp slot).choose
  rw [width, ← totalsWidth] at small
  exact Suite.encryptsBit_iff.mpr ((each (List.getElem?_eq_getElem small) slot).resolve_right
    fun hit => bad ⟨j, ct, slot, hit⟩)

namespace Tally

/-- The published numbers themselves obey the bound even before making
    any assumption about the truth of the cryptographic proof statements. -/
theorem Opened.reported_cap {p : Parameters} {s : ContestShape} {i : Nat}
    {g : CountRow.Group} {cs : List Cipher} (ok : Opened p s i g cs)
    (binary : s.bound = 1) (unranked : s.ranked = false) :
    g.totals.sum ≤ g.group.ballots * s.votesAllowed := by
  by_cases limit : s.votesAllowed < s.columns
  · exact ok.limit (by simpa [ContestRandomness.needsLimit, binary, unranked] using limit)
  have sum {xs : List Nat} (le : ∀ n ∈ xs, n ≤ g.group.ballots) :
      xs.sum ≤ g.group.ballots * xs.length := by
    induction xs with
    | nil => simp
    | cons n xs ih =>
      obtain ⟨first, rest⟩ := List.forall_mem_cons.mp le
      simpa only [List.sum_cons, List.length_cons, Nat.mul_succ, Nat.add_comm] using
        Nat.add_le_add first (ih rest)
  apply Nat.le_trans (sum fun n h => by simpa [binary] using (ok.bounded n h).2)
  rw [ok.width]
  exact Nat.mul_le_mul_left _ (Nat.le_of_not_gt limit)

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest} {raw : Bytes}
  {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input} {v : Lifecycle.Checked d code base}
  {x : TallyLog.Input} {t : Checked v x} {ri gi : Nat} {out : Result}
  {reported : SumGroups.Group × List Nat}

def GroupEvidence.AggregateHit (e : GroupEvidence t ri gi out reported) (i : Nat) (row : List Cipher) : Prop :=
  ∃ c entry item h,
    (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[i]? = some c ∧
    c.ballot ∈ v.counted ∧ SumInput.SignedAt v out.contest c ∧
    (x.entries base)[c.ballot.position]? = some (LogEntry.codec.encode entry) ∧
    base.snapshot.ballots[Audit.headerIndex base.snapshot.rows c.ballot.position]? = some item ∧
    BallotHeader.bind 1 code entry item.header = .ok h ∧
    ContestProof.ForcedAggregate v.admitted.result.keys.joint (BallotHeader.binding code h).digest
      out.contest c.part row e.verified.grouped.contest.shape.votesAllowed

theorem GroupEvidence.row_cap (e : GroupEvidence t ri gi out reported) {i : Nat} {row : List Cipher}
    (found : e.matrix[i]? = some row) :
    int4096.ones v.admitted.result.keys.joint row ≤ e.verified.grouped.contest.shape.votesAllowed ∨
    (∃ j ct, row[j]? = some ct ∧ e.SelectionHit j i ct) ∨ e.AggregateHit i row := by
  obtain ⟨c, slot, read, signed, witnessed, counted⟩ := e.signed_row found
  rcases bits_or_hit (SumAggregate.read_ok read).1 e.opened.width
    (fun atTotal cell => e.bit_or_hit atTotal found cell) with bits | hit
  · have source := signed
    obtain ⟨entry, item, h, _, _, _, shape, _, atEntry, atItem, ballot, _, _, _, _, name,
      _, _, _, verified⟩ := signed
    have rule := ((Definition.parse_shape_sources d.parsed).1
      _ (List.mem_of_find?_eq_some e.verified.grouped.declared)).2
    rcases ContestProof.cap_or_forced verified read rule.binary rule.unranked v.admitted.result.keys.member
      e.opened.position.2 rule.votesFit bits with good | forced
    · exact .inl good
    · refine .inr (.inr ⟨c, entry, item, h, slot, counted, source, witnessed.trans atEntry, atItem, ?_, ?_⟩)
      · rw [← v.admitted.pins.2.2]; exact ballot.1
      · rwa [name] at forced
  · exact .inr (.inl hit)

end Tally

namespace AmendedTally

variable {mode : Definition.Mode} {pin code : Digest} {base : AmendedCanvass.Input}
  {v : AmendedCanvass.Checked mode pin code base} {x : TallyLog.Input} {t : Checked v x}
  {ri gi : Nat} {out : Tally.Result} {reported : SumGroups.Group × List Nat}

def GroupEvidence.AggregateHit (e : GroupEvidence t ri gi out reported) (i : Nat) (row : List Cipher) : Prop :=
  ∃ s : SignedInput e i row,
    ContestProof.ForcedAggregate v.audit.timeline.ceremony.keys.joint
      (BallotHeader.binding (ElectionContext.state code
        (DefinitionTimeline.amendmentIds (base.admission.rules.entries.take s.receipt.position)))
        s.receipt.header).digest out.contest s.contribution.part row e.verified.grouped.contest.shape.votesAllowed

theorem GroupEvidence.row_cap (e : GroupEvidence t ri gi out reported) {i : Nat} {row : List Cipher}
    (found : e.matrix[i]? = some row) :
    int4096.ones v.audit.timeline.ceremony.keys.joint row ≤ e.verified.grouped.contest.shape.votesAllowed ∨
    (∃ j ct, row[j]? = some ct ∧ e.SelectionHit j i ct) ∨ e.AggregateHit i row := by
  obtain ⟨s⟩ := e.signed_row found
  rcases bits_or_hit (SumAggregate.read_ok s.read).1 e.opened.width
    (fun atTotal cell => e.bit_or_hit atTotal found cell) with bits | hit
  · have rule := ((Definition.parse_shape_sources v.audit.timeline.view.current.checked.parsed).1
      _ (List.mem_of_find?_eq_some e.verified.grouped.declared)).2
    rcases ContestProof.cap_or_forced s.binding.2.2 s.read rule.binary rule.unranked
      v.audit.timeline.ceremony.keys.member e.opened.position.2 rule.votesFit bits with good | forced
    · exact .inl good
    · have name := s.signed.named.trans (congrArg Tally.Result.contest e.result_eq).symm
      exact .inr (.inr ⟨s, name ▸ forced⟩)
  · exact .inr (.inl hit)

end AmendedTally
end SafeVote.Format2
