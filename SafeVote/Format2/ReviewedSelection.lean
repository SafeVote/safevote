import SafeVote.Format2.ReviewedChallenge

/-! # Opening the other rows of a reviewed binary column

Recover the selection proof at the same column of the same signed part.
The aggregate limit proof has a different scope and is not a proof that
an individual ciphertext encrypts a bit. -/
namespace SafeVote.Format2
open Profile Cbor

namespace ContestProof

theorem loop_checked {why : String} {α : Type} {xs : List α} (test : α → Bool)
    (ok : forIn xs PUnit.unit (fun x _ => do
      require (test x) why
      pure (.yield .unit)) = (Except.ok PUnit.unit : Check PUnit)) :
    ∀ x ∈ xs, test x = true := by
  induction xs with
  | nil => simp
  | cons x xs ih =>
    rw [List.forIn_cons] at ok
    obtain ⟨_, first, rest⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, passed, step⟩ := Profile.Checked.bind_ok.mp first
    rw [← Profile.Checked.pure_ok.mp step] at rest
    exact List.forall_mem_cons.mpr ⟨Profile.Checked.require_ok.mp passed, ih rest⟩

theorem member_column {v : Value} {ct : Cipher} (ok : readColumn v = .ok ct) :
    int4096.InGroup ct := by
  unfold readColumn at ok
  split at ok
  · obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, group, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, done⟩ := Profile.Checked.bind_ok.mp ok
    cases done
    exact Bool.and_eq_true_iff.mp (Profile.Checked.require_ok.mp group)
  · cases ok

private theorem proof_width {s : ContestShape} {name : String}
    {columns proofs xs : List Value} {limit text : Value} {j : Nat}
    (ok : BallotPart.inspect s
      (.array [.text name, .array columns, .array proofs, limit, text]) = .ok ())
    (atProof : proofs[j]? = some (.array xs)) :
    xs.length = s.bound + 1 := by
  simp only [BallotPart.inspect] at ok
  split at ok
  · cases ok
  split at ok
  · cases ok
  split at ok
  · rename_i h
    simp only [Bool.and_eq_true] at h
    have step := List.all_eq_true.mp h.1.1.2 _ (List.mem_of_getElem? atProof)
    exact eq_of_beq (Bool.and_eq_true_iff.mp step).1
  · cases ok

/-- The exact proof value, column and hash input in a signed part, for a
    false binary statement hitting the unique challenge for its commitments. -/
def ForcedSelection (key : Nat) (ballot : Digest) (contest : Token)
    (raw : Bytes) (j : Nat) (ct : Cipher) : Prop :=
  ∃ columns proofs limits col proof rs,
    raw = encode (.array [.text contest.val, .array columns, .array proofs, .array limits, .array []]) ∧
    columns[j]? = some col ∧ readColumn col = .ok ct ∧
    proofs[j]? = some proof ∧ readProof proof = .ok rs ∧
    j < 2^64 ∧ rs.length = 2 ∧ (∀ r ∈ rs, r.valid = true) ∧
    ¬ int4096.EncryptsUpTo key ct 1 ∧
    let scope : Scope := ⟨ballot, contest, .selection j.toUInt64⟩
    let commits := int4096.branchCommits key ct.a ct.b rs
    let challenge := num (sha (scope.input ct 1 commits)) % q
    (rs.map (·.c)).sum % q = challenge ∧ challenge = int4096.forcedLimit key ct commits

variable {s current : ContestShape} {ballot expected : Digest} {key j : Nat}
  {budget : ContestRandomness.Budget} {raw : Bytes} {row : List Cipher} {ct : Cipher}

private theorem branch_shape {cols proofs : List Value} {name : String}
    {limit text proof : Value} {rs : List Response}
    (old : BallotPart.inspect s
      (.array [.text name, .array cols, .array proofs, limit, text]) = .ok ())
    (new : BallotPart.inspect current
      (.array [.text name, .array cols, .array proofs, limit, text]) = .ok ())
    (atProof : proofs[j]? = some proof) (parsed : readProof proof = .ok rs) :
    s.bound = current.bound := by
  cases proof with
  | array xs => exact Nat.succ.inj ((proof_width old atProof).symm.trans (proof_width new atProof))
  | _ => cases (show (Except.error "ballot.shape" : Check (List Response)) = .ok rs from parsed)

/-- The original shape need not equal the shape used in the final count.
    Both readers inspect the very same response array at this position,
    so its length fixes the original branch count as well. -/
theorem bit_or_forced (verified : verify s budget ballot key expected raw = .ok ())
    (read : SumAggregate.read current raw = .ok row) (binary : current.bound = 1)
    (memberKey : member key = true) (small : j < 2^64) (cell : row[j]? = some ct) :
    int4096.EncryptsUpTo key ct 1 ∨ ForcedSelection key ballot s.id raw j ct := by
  obtain ⟨size, _, part, bytes, inspect, accepted⟩ := verify_bound verified
  obtain ⟨cols, proofs, limit, text, rfl, width, count⟩ := BallotPart.inspect_ok inspect
  have decoded := Cbor.decode_encode (limits := ⟨16, BallotPart.maxBytes⟩) (by decide)
    (BallotPart.inspect_bounds inspect).1 (by rwa [← bytes])
  unfold SumAggregate.read at read
  iterate 3 obtain ⟨_, _, read⟩ := Profile.Checked.bind_ok.mp read
  rw [bytes, decoded] at read
  obtain ⟨u, final, rest⟩ := Profile.Checked.bind_ok.mp read
  cases u
  cases limit with
  | array limits =>
    cases text with
    | array tail =>
      cases tail with
      | nil =>
        have mapped : cols.mapM readColumn = .ok row := rest
        obtain ⟨cs, checked, accepted⟩ := Profile.Checked.bind_ok.mp accepted
        cases Except.ok.inj (mapped.symm.trans checked)
        obtain ⟨rs, parsed, accepted⟩ := Profile.Checked.bind_ok.mp accepted
        obtain ⟨_, _, accepted⟩ := Profile.Checked.bind_ok.mp accepted
        obtain ⟨u, loop, _⟩ := Profile.Checked.bind_ok.mp accepted
        cases u
        have every := loop_checked (xs := (row.zip rs).zipIdx)
          (fun p => PublicLimit.check (Scope.challenge ⟨ballot, s.id, .selection p.2.toUInt64⟩)
            key p.1.1 s.bound p.1.2) loop
        have hj := (List.getElem?_eq_some_iff.mp cell).choose
        rw [(traversal mapped).1] at hj
        have col := List.getElem?_eq_getElem hj
        obtain ⟨_, atCt, readCt⟩ := (traversal mapped).2 col
        cases Option.some.inj (cell.symm.trans atCt)
        have hp : j < proofs.length := by rwa [count, ← width]
        have atP := List.getElem?_eq_getElem hp
        obtain ⟨answers, atAnswers, readAnswers⟩ := (traversal parsed).2 atP
        have one := (branch_shape inspect final atP readAnswers).trans binary
        let scope : Scope := ⟨ballot, s.id, .selection j.toUInt64⟩
        have passed : int4096.limitOKWith scope.challenge key ct s.bound answers = true :=
          every ((ct, answers), j) (List.mem_zipIdx_iff_getElem?.mpr
            (List.getElem?_zip_eq_some.mpr ⟨cell, atAnswers⟩))
        rw [one] at passed
        by_cases good : int4096.EncryptsUpTo key ct 1
        · exact .inl good
        · obtain ⟨_, len, valid, sum⟩ := Suite.limitOKWith_iff.mp passed
          exact .inr ⟨cols, proofs, limits, _, _, answers, bytes, col, readCt, atP, readAnswers,
            small, len, valid, good, sum, Scope.forced memberKey (member_column readCt) passed good⟩
      | cons => cases (show (Except.error "ballot.shape" : Check Unit) = .ok () from accepted)
    | _ => cases (show (Except.error "ballot.shape" : Check Unit) = .ok () from accepted)
  | _ => cases (show (Except.error "ballot.shape" : Check Unit) = .ok () from accepted)

end ContestProof

namespace Tally

/-- The two lists give actual bit openings for all other occurrences in
    the reviewed column. The alternatives name a particular guardian factor
    or a different row's signed selection proof. They are algebraic events,
    without a probability estimate or an assumption excluding either. -/
def ReviewedBinary (params : Parameters) (contest : Token) (gi ballots : Nat)
    (matrix : List (List Cipher)) (shares : List SumShares.Share) (i j n bit : Nat)
    (hit : Nat → Cipher → Prop) : Prop :=
  (∃ before after : List (Nat × Nat),
    (matrix.take i).filterMap (·[j]?) =
      (before.map fun x => int4096.lifted params.keys.joint x.1 x.2) ∧
    (matrix.drop (i + 1)).filterMap (·[j]?) =
      (after.map fun x => int4096.lifted params.keys.joint x.1 x.2) ∧
    (∀ x ∈ before, x.2 < 2) ∧ (∀ x ∈ after, x.2 < 2) ∧
    before.length + 1 + after.length = ballots ∧
      n = (before.map Prod.snd).sum + bit + (after.map Prod.snd).sum ∧ n ≤ ballots ∧ ballots < q) ∨
  SumShares.ForcedFactor params.code params.canvassRoot contest gi j params.keys shares
    (int4096.product (matrix.filterMap (·[j]?))) ∨
  ∃ k row ct, k ≠ i ∧ matrix[k]? = some row ∧ row[j]? = some ct ∧ hit k ct

private theorem open_bits {key : Nat} {cts : List Cipher}
    (all : ∀ ct ∈ cts, int4096.EncryptsUpTo key ct 1) :
    ∃ xs : List (Nat × Nat), cts = (xs.map fun x => int4096.lifted key x.1 x.2) ∧
      ∀ x ∈ xs, x.2 < 2 := by
  induction cts with
  | nil => exact ⟨[], rfl, by simp⟩
  | cons ct cts ih =>
    obtain ⟨m, le, r, enc⟩ := all ct List.mem_cons_self
    obtain ⟨xs, eq, bits⟩ := ih (fun x mem => all x (List.mem_cons_of_mem _ mem))
    exact ⟨(r, m) :: xs, by rw [List.map_cons, eq, enc],
      List.forall_mem_cons.mpr ⟨Nat.lt_succ_of_le le, bits⟩⟩

private theorem resolve {params : Parameters} {contest : Token} {gi ballots i j n bit : Nat}
    {matrix : List (List Cipher)} {shares : List SumShares.Share} {hit : Nat → Cipher → Prop}
    (checked : ColumnOrForced params contest gi ballots matrix shares i j n bit)
    (checkRow : ∀ {k row ct}, matrix[k]? = some row → row[j]? = some ct →
      int4096.EncryptsUpTo params.keys.joint ct 1 ∨ hit k ct) :
    ReviewedBinary params contest gi ballots matrix shares i j n bit hit := by
  rcases checked with total | forced
  · by_cases bad : ∃ k row ct, k ≠ i ∧ matrix[k]? = some row ∧ row[j]? = some ct ∧ hit k ct
    · exact .inr (.inr bad)
    have each {k : Nat} {row : List Cipher} {ct : Cipher} (ne : k ≠ i)
        (atRow : matrix[k]? = some row) (cell : row[j]? = some ct) :=
      (checkRow atRow cell).resolve_right (fun h => bad ⟨k, row, ct, ne, atRow, cell, h⟩)
    have left : ∀ ct ∈ (matrix.take i).filterMap (·[j]?),
        int4096.EncryptsUpTo params.keys.joint ct 1 := by
      intro ct mem
      obtain ⟨row, found, cell⟩ := List.mem_filterMap.mp mem
      obtain ⟨k, atRow⟩ := List.mem_iff_getElem?.mp found
      rw [List.getElem?_take] at atRow
      split at atRow
      · exact each (by omega) atRow cell
      · cases atRow
    have right : ∀ ct ∈ (matrix.drop (i + 1)).filterMap (·[j]?),
        int4096.EncryptsUpTo params.keys.joint ct 1 := by
      intro ct mem
      obtain ⟨row, found, cell⟩ := List.mem_filterMap.mp mem
      obtain ⟨k, atRow⟩ := List.mem_iff_getElem?.mp found
      rw [List.getElem?_drop] at atRow
      exact each (by omega) atRow cell
    obtain ⟨before, first, low⟩ := open_bits left
    obtain ⟨after, last, high⟩ := open_bits right
    exact .inl ⟨before, after, first, last, low, high, total before after first last low high⟩
  · exact .inr (.inl forced)

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}
  {v : Lifecycle.Checked d code base} {x : TallyLog.Input} {t : Checked v x}
  {ri gi i j n bit : Nat} {out : Result} {reported : SumGroups.Group × List Nat}

/-- Locate the signed ballot and header in the witnessed record, not just
    some proof for the same ciphertext. -/
def GroupEvidence.SelectionHit (e : GroupEvidence t ri gi out reported)
    (j k : Nat) (ct : Cipher) : Prop :=
  ∃ c entry item h,
    (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[k]? = some c ∧
    c.ballot ∈ v.counted ∧ SumInput.SignedAt v out.contest c ∧
    (x.entries base)[c.ballot.position]? = some (LogEntry.codec.encode entry) ∧
    base.snapshot.ballots[Audit.headerIndex base.snapshot.rows c.ballot.position]? = some item ∧
    BallotHeader.bind 1 code entry item.header = .ok h ∧
    ContestProof.ForcedSelection v.admitted.result.keys.joint
      (BallotHeader.binding code h).digest out.contest c.part j ct

/-- The ballot proof for any contributing occurrence, independently of a reviewed voter. -/
theorem GroupEvidence.bit_or_hit (e : GroupEvidence t ri gi out reported)
    (claimed : reported.2[j]? = some n) {k : Nat} {row : List Cipher} {ct : Cipher}
    (atRow : e.matrix[k]? = some row) (cell : row[j]? = some ct) :
    int4096.EncryptsUpTo v.admitted.result.keys.joint ct 1 ∨ e.SelectionHit j k ct := by
  obtain ⟨c, slot, read, signed, witnessed, counted⟩ := e.signed_row atRow
  have source := signed
  obtain ⟨entry, item, h, _, _, _, shape, _, atEntry, atItem, ballot, _, _, _, _, name,
    _, _, _, verified⟩ := signed
  have hj : j < e.verified.grouped.contest.shape.columns :=
    e.opened.width ▸ (List.getElem?_eq_some_iff.mp claimed).choose
  have binary := ((Definition.parse_shape_sources d.parsed).1
    _ (List.mem_of_find?_eq_some e.verified.grouped.declared)).2.binary
  rcases ContestProof.bit_or_forced verified read binary v.admitted.result.keys.member
      (Nat.lt_trans hj e.opened.position.2) cell with good | forced
  · exact .inl good
  · refine .inr ⟨c, entry, item, h, slot, counted, source, witnessed.trans atEntry, atItem, ?_, ?_⟩
    · rw [← v.admitted.pins.2.2]
      exact ballot.1
    · rwa [name] at forced

/-- Apply to the ordinary reviewed bit. The binary bound is checked on
    the reporting shape. No other voter's opening is an input. -/
theorem GroupEvidence.reviewed_binary (e : GroupEvidence t ri gi out reported)
    (claimed : reported.2[j]? = some n)
    (total : BitColumn v.admitted.result.keys.joint d.election.authorities.threshold.toNat
      reported.1.ballots e.matrix e.shares i j n bit) :
    ReviewedBinary (parameters v) out.contest gi reported.1.ballots e.matrix e.shares
      i j n bit (e.SelectionHit j) := by
  apply resolve (e.reviewed_or_forced claimed total)
  exact e.bit_or_hit claimed

end Tally

namespace AmendedTally

variable {mode : Definition.Mode} {pin code : Digest} {base : AmendedCanvass.Input}
  {v : AmendedCanvass.Checked mode pin code base} {x : TallyLog.Input} {t : Checked v x}
  {ri gi i j n bit : Nat} {out : Tally.Result} {reported : SumGroups.Group × List Nat}

/-- Use the source ballot's amendment prefix, even when the reported
    version was activated after this ballot was cast. -/
def GroupEvidence.SelectionHit (e : GroupEvidence t ri gi out reported)
    (j k : Nat) (ct : Cipher) : Prop :=
  ∃ row, ∃ s : SignedInput e k row,
    e.matrix[k]? = some row ∧ row[j]? = some ct ∧
    ContestProof.ForcedSelection v.audit.timeline.ceremony.keys.joint
      (BallotHeader.binding (ElectionContext.state code
        (DefinitionTimeline.amendmentIds (base.admission.rules.entries.take s.receipt.position)))
        s.receipt.header).digest out.contest s.contribution.part j ct

/-- The ballot proof for any contributing occurrence, independently of a reviewed voter. -/
theorem GroupEvidence.bit_or_hit (e : GroupEvidence t ri gi out reported)
    (claimed : reported.2[j]? = some n) {k : Nat} {row : List Cipher} {ct : Cipher}
    (atRow : e.matrix[k]? = some row) (cell : row[j]? = some ct) :
    int4096.EncryptsUpTo v.audit.timeline.ceremony.keys.joint ct 1 ∨ e.SelectionHit j k ct := by
  obtain ⟨s⟩ := e.signed_row atRow
  have hj : j < e.verified.grouped.contest.shape.columns :=
    e.opened.width ▸ (List.getElem?_eq_some_iff.mp claimed).choose
  have binary := ((Definition.parse_shape_sources v.audit.timeline.view.current.checked.parsed).1
    _ (List.mem_of_find?_eq_some e.verified.grouped.declared)).2.binary
  rcases ContestProof.bit_or_forced s.binding.2.2 s.read binary v.audit.timeline.ceremony.keys.member
      (Nat.lt_trans hj e.opened.position.2) cell with good | forced
  · exact .inl good
  · have name := s.signed.named.trans (congrArg Tally.Result.contest e.result_eq).symm
    exact .inr ⟨row, s, atRow, cell, name ▸ forced⟩

/-- Apply to the named, surviving amended bit. Every other included
    occurrence uses its own originally verified proof. -/
theorem GroupEvidence.reviewed_binary (e : GroupEvidence t ri gi out reported)
    (claimed : reported.2[j]? = some n)
    (total : Tally.BitColumn v.audit.timeline.ceremony.keys.joint
      v.audit.timeline.start.checked.election.authorities.threshold.toNat
      reported.1.ballots e.matrix e.shares i j n bit) :
    Tally.ReviewedBinary (parameters v) out.contest gi reported.1.ballots e.matrix e.shares
      i j n bit (e.SelectionHit j) := by
  apply Tally.resolve (e.reviewed_or_forced claimed total)
  exact e.bit_or_hit claimed

end AmendedTally
end SafeVote.Format2
