import SafeVote.Format2.AmendedTally
import SafeVote.Format2.TallySound

/-! # Encrypted sources and openings for amended tallies (SVX1)

The suffix index locates the signed count row. The group and column
indices select its guardian proof context. Each encrypted matrix row
comes from its own retained part on a selected ballot. -/

namespace SafeVote.Format2.AmendedTally
open Profile

variable {mode : Definition.Mode} {pin code : Digest} {base : AmendedCanvass.Input}
  {v : AmendedCanvass.Checked mode pin code base} {x : TallyLog.Input}

theorem Rows.atIndex {state : Sig.Keccak.Shake256} {rows : List TallyLog.Row}
    {outputs : List Tally.Result} (all : Rows v state rows outputs) {i : Nat} {out : Tally.Result}
    (found : outputs[i]? = some out) :
    ∃ r, rows[i]? = some r ∧
      ∃ verified : Verified v ((rows.take i).foldl TallyLog.advance state) r,
        out = Tally.result verified.auth.signed.body verified.auth.unknown := by
  induction all generalizing i with
  | nil => simp at found
  | cons ok tail ih =>
    cases i with
    | zero => exact ⟨_, rfl, ok, (Option.some.inj found).symm⟩
    | succ i => exact ih (i := i) found

/-- The exact witness for a returned group. The matrix is reconstructed
    from the selected parts, and the aggregate and guardian checks use the
    very same column vector. All this evidence is obtained in Prop. -/
structure GroupEvidence (t : Checked v x) (ri gi : Nat) (out : Tally.Result)
    (reported : SumGroups.Group × List Nat) where
  returned : t.results[ri]? = some out
  found : out.groups[gi]? = some reported
  source : TallyLog.Row
  located : x.rows[ri]? = some source
  verified : Verified v ((x.rows.take ri).foldl TallyLog.advance (TallyLog.startWith v.schedule.canvass)) source
  result_eq : out = Tally.result verified.auth.signed.body verified.auth.unknown
  shares : List SumShares.Share
  signed : verified.auth.signed.body.groups[gi]? = some ⟨reported.1, reported.2, shares⟩
  columns : List Cipher
  computed : verified.grouped.outputs[gi]? = some columns
  size : (SumInput.parts verified.grouped.collected.inputs reported.1).length = reported.1.ballots
  product : SumAggregate.aggregate verified.grouped.contest.shape
    (SumInput.parts verified.grouped.collected.inputs reported.1) = .ok columns
  opened : Tally.Opened (parameters v) verified.grouped.contest.shape gi
    ⟨reported.1, reported.2, shares⟩ columns
  matrix : List (List Cipher)
  decoded : (SumInput.parts verified.grouped.collected.inputs reported.1).mapM
    (SumAggregate.read verified.grouped.contest.shape) = .ok matrix

variable {ri gi : Nat} {out : Tally.Result} {reported : SumGroups.Group × List Nat}

theorem Checked.atGroup (t : Checked v x) (returned : t.results[ri]? = some out)
    (found : out.groups[gi]? = some reported) :
    Nonempty (GroupEvidence t ri gi out reported) := by
  obtain ⟨source, loc, ok, rfl⟩ := t.checked.atIndex returned
  have signed := found
  simp only [Tally.result, List.getElem?_map] at signed
  obtain ⟨⟨group, totals, shares⟩, atGroup, rfl⟩ := Option.map_eq_some_iff.mp signed
  have cell : (ok.auth.signed.body.groups.map CountRow.Group.group)[gi]? = some group := by
    rw [List.getElem?_map, atGroup]; rfl
  obtain ⟨columns, computed, size, product, _⟩ := ok.grouped.products.atGroup gi group cell
  obtain ⟨opened⟩ := ok.combined.atIndex atGroup computed
  rw [Nat.zero_add] at opened
  obtain ⟨_, _, matrix, decoded, _⟩ := SumAggregate.aggregate_ok product
  exact ⟨⟨returned, found, source, loc, ok, rfl, shares, atGroup, columns, computed, size,
    product, opened, matrix, decoded⟩⟩

variable {t : Checked v x}

/-- The full witnessed sequence contains this exact canonical entry at
    the corresponding offset, with matching signed body and contest. -/
theorem GroupEvidence.authenticated (e : GroupEvidence t ri gi out reported) :
    (x.entries base.lifecycle)[base.admission.rows.length + ri]? =
      some (LogEntry.codec.encode e.verified.auth.entry) ∧
    e.source.body = CountRow.codec.encode e.verified.auth.signed.body ∧
    e.verified.auth.entry.id.val = sha (CountRow.signingInput 1 code e.verified.auth.signed.body) ∧
    e.verified.grouped.contest.shape.id = out.contest ∧
    e.verified.grouped.collected.inputs.map SumInput.Contribution.ballot =
      (v.selected.filter (AmendedSum.participates out.contest)).map AmendedCanvass.asBallot := by
  have bound := CountRow.bind_ok e.verified.auth.signed.bound
  refine ⟨?_, bound.2.2.2.1, bound.2.2.2.2.2.1, ?_, ?_⟩
  · change (base.admission.rows.map RollPrefix.Row.raw ++
      x.rows.map TallyLog.Row.raw)[base.admission.rows.length + ri]? = _
    rw [List.getElem?_append_right (by simp), List.length_map,
      Nat.add_sub_cancel_left, List.getElem?_map, e.located]
    exact congrArg some (LogEntry.decode_ok e.verified.auth.decoded).1
  · rw [congrArg Tally.Result.contest e.result_eq]
    have same := List.find?_some e.verified.grouped.declared
    exact eq_of_beq same
  · rw [congrArg Tally.Result.contest e.result_eq]
    exact e.verified.grouped.collected.ordered

/-- A reported column has one contribution per assigned ballot, in the
    order given by the counted-set collector. All guardian factors and the
    combination check use the product of those exact contributions. -/
theorem GroupEvidence.column (e : GroupEvidence t ri gi out reported) {j n : Nat}
    (claimed : reported.2[j]? = some n) :
    let selected := e.matrix.filterMap (·[j]?)
    let ds := (SumShares.factors e.shares).filterMap (·[j]?)
    selected.length = reported.1.ballots ∧
    e.columns[j]? = some (int4096.product selected) ∧
    (SumShares.factors e.shares).map (fun fs => fs[j]?) = ds.map some ∧
    ds.length = v.audit.timeline.start.checked.election.authorities.threshold.toNat ∧
    mul (int4096.recombine (int4096.weights (SumShares.indices e.shares)) ds) (power g n) =
      (int4096.product selected).b := by
  have hj : j < e.verified.grouped.contest.shape.columns :=
    e.opened.width ▸ (List.getElem?_eq_some_iff.mp claimed).choose
  obtain ⟨_, _, matrix, decoded, _, products⟩ := SumAggregate.aggregate_ok e.product
  have same := Except.ok.inj (decoded.symm.trans e.decoded)
  subst matrix
  obtain ⟨length, aggregate⟩ := products j hj
  obtain ⟨ds, paired, count, equation⟩ := e.opened.column aggregate claimed
  have factors : (SumShares.factors e.shares).filterMap (·[j]?) = ds := by
    have eq := congrArg (List.filterMap id) paired
    simpa [List.filterMap_map, Function.comp_def] using eq
  dsimp only
  rw [factors]
  exact ⟨length.trans e.size, aggregate, paired, count, equation⟩

/-- Each guardian in the signed group has a checked proof for this exact
    product, bound to the authenticated close, contest and both indices. -/
theorem GroupEvidence.guardian (e : GroupEvidence t ri gi out reported)
    {j n : Nat} (claimed : reported.2[j]? = some n)
    {share : SumShares.Share} (present : share ∈ e.shares) :
    ∃ key f, v.audit.timeline.ceremony.keys.shareBytes[share.1.toNat - 1]? = some key ∧
      share.2[j]? = some f ∧ SumShares.valid f = true ∧
      (SumShares.response f).c = SumShares.Scope.challenge
        ⟨code, v.certified.canvass.body.root, out.contest, gi.toUInt64, j.toUInt64, share.1⟩
        key (int4096.product (e.matrix.filterMap (·[j]?))) f := by
  have proof := e.opened.proof present (e.column claimed).2.1
  rw [e.authenticated.2.2.2.1] at proof
  exact proof

/-- Conditional soundness for a particular published total. The assumptions
    concern precisely the ciphertexts and factors in the selected column:
    they encrypt the given openings under the ceremony key, the true sum is
    below the group order, and every factor is honest for the same member
    commitments of degree below the threshold. No openings are requested
    during execution, and no random-oracle assumption is introduced here. -/
theorem GroupEvidence.honest_total (e : GroupEvidence t ri gi out reported)
    {j n : Nat} {openings : List (Nat × Nat)} {rest : List Nat}
    (claimed : reported.2[j]? = some n)
    (encrypted : e.matrix.filterMap (·[j]?) =
      openings.map fun x => int4096.lifted v.audit.timeline.ceremony.keys.joint x.1 x.2)
    (small : (openings.map Prod.snd).sum < q)
    (degree : rest.length < v.audit.timeline.start.checked.election.authorities.threshold.toNat)
    (members : ∀ x ∈ rest, member x = true)
    (honest : ∀ p ∈ (SumShares.indices e.shares).zip
        ((SumShares.factors e.shares).filterMap (·[j]?)),
      int4096.HonestShare (v.audit.timeline.ceremony.keys.joint :: rest) p.1
        (int4096.product (e.matrix.filterMap (·[j]?))) p.2) :
    openings.length = reported.1.ballots ∧ n = (openings.map Prod.snd).sum := by
  have hj : j < e.verified.grouped.contest.shape.columns :=
    e.opened.width ▸ (List.getElem?_eq_some_iff.mp claimed).choose
  obtain ⟨_, aggregate, factors, _⟩ := e.column claimed
  obtain ⟨length, lifted⟩ := SumAggregate.aggregate_lifted e.product e.decoded hj
    v.audit.timeline.ceremony.keys.member encrypted
  rw [Option.some.inj (aggregate.symm.trans lifted)] at honest
  exact ⟨length.trans e.size,
    e.opened.honest_total lifted claimed small degree members factors honest⟩

private theorem mapM_source {α β : Type} {f : α → Check β} {xs : List α} {ys : List β}
    (ok : xs.mapM f = .ok ys) {i : Nat} {b : β} (hit : ys[i]? = some b) :
    ∃ a, xs[i]? = some a ∧ f a = .ok b := by
  induction xs generalizing ys i with
  | nil => cases ok; simp at hit
  | cons a xs ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨y, first, rest⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨tail, later, final⟩ := Profile.Checked.bind_ok.mp rest
    cases final
    cases i with
    | zero => cases Option.some.inj hit; exact ⟨a, rfl, first⟩
    | succ i => exact ih later (i := i) hit

/-- Indices here refer to occurrences. Two voters may supply identical
    ciphertext bytes without making their evidence interchangeable. -/
structure SignedInput (e : GroupEvidence t ri gi out reported) (i : Nat) (row : List Cipher) where
  contribution : SumInput.Contribution
  slot : (e.verified.grouped.collected.inputs.filter
    (fun c => reported.1.cells.contains c.cell))[i]? = some contribution
  read : SumAggregate.read e.verified.grouped.contest.shape contribution.part = .ok row
  receipt : AmendedScan.Receipt
  selected : receipt ∈ v.selected
  digest : Digest
  retained : (out.contest, digest) ∈ receipt.retained
  ballot : contribution.ballot = AmendedCanvass.asBallot receipt
  signed : AmendedCanvass.SignedPart v receipt e.verified.auth.signed.body.contestId digest
  part : contribution.part = signed.raw
  cell : contribution.cell = ⟨signed.leaf.unitId, signed.leaf.category⟩
  witnessed : (x.entries base.lifecycle)[receipt.position]? =
    some (LogEntry.codec.encode signed.entry)

/-- The same header is in the final checkpoint at its original log
    position. Both the assigned reporting cell and the ciphertext bytes
    come from that selected ballot's authenticated source. -/
theorem GroupEvidence.signed_row (e : GroupEvidence t ri gi out reported)
    {i : Nat} {row : List Cipher} (found : e.matrix[i]? = some row) :
    Nonempty (SignedInput e i row) := by
  obtain ⟨raw, atRaw, read⟩ := mapM_source e.decoded found
  rw [SumInput.parts, List.getElem?_map] at atRaw
  obtain ⟨c, slot, rfl⟩ := Option.map_eq_some_iff.mp atRaw
  have inside := (List.mem_filter.mp (List.mem_of_getElem? slot)).1
  obtain ⟨b, selected, digest, retained, ballot, s, part, cell⟩ :=
    e.verified.grouped.collected.source c inside
  have located : (x.entries base.lifecycle)[b.position]? = some (LogEntry.codec.encode s.entry) := by
    change (base.admission.rows.map RollPrefix.Row.raw ++ x.rows.map TallyLog.Row.raw)[b.position]? = _
    rw [(DefinitionTimeline.verifyRows_pins v.audit.replayed).entries,
      List.getElem?_append_left (List.getElem?_eq_some_iff.mp s.row).choose]
    exact s.row
  have named : out.contest = e.verified.auth.signed.body.contestId :=
    congrArg Tally.Result.contest e.result_eq
  refine ⟨⟨c, slot, read, b, selected, digest, ?_, ballot, s, part, cell, located⟩⟩
  rwa [named]

/-- The tracker hashes the signing input with the pinned election code.
    The hybrid branch signs that input directly; the platform branch checks
    an assertion challenging its tracker. The original part proof uses the
    same code and the amendment prefix at the ballot position. -/
theorem SignedInput.binding {e : GroupEvidence t ri gi out reported} {i : Nat} {row : List Cipher}
    (s : SignedInput e i row) :
    s.signed.entry.id.val = sha (BallotHeader.signingInput 1 code s.receipt.header) ∧
    Nonempty (SignedBallot.AuthenticationAt 1 code s.receipt.header.credentialId
      (DefinitionBallot.policy s.signed.epoch.checked.election)
      ⟨s.signed.item.credential, s.signed.entry, s.signed.item.header, s.signed.item.parts⟩
      s.receipt.header) ∧
    ContestProof.verify s.signed.shape Audit.work
      (BallotHeader.binding (ElectionContext.state code
        (DefinitionTimeline.amendmentIds (base.admission.rules.entries.take s.receipt.position)))
        s.receipt.header).digest v.audit.timeline.ceremony.keys.joint s.digest s.contribution.part =
      .ok () := by
  have tracker := (BallotHeader.bind_ok s.signed.bound).2.2.2.2.2.2.1
  have signature := s.signed.signed
  have proof := s.signed.verified
  rw [v.ballotCode_eq] at tracker signature proof
  rw [s.part]
  exact ⟨tracker, signature, proof⟩

/-- Filtering by the retained contest and then by reporting cell cannot
    duplicate a voter, even if ciphertexts or registration cells coincide. -/
theorem GroupEvidence.unique (e : GroupEvidence t ri gi out reported) :
    ((e.verified.grouped.collected.inputs.filter (fun c => reported.1.cells.contains c.cell)).map
      (fun c => c.ballot.handle)).Nodup := by
  apply List.Nodup.sublist (List.filter_sublist.map _)
  rw [← show Canvass.Ballot.handle ∘ SumInput.Contribution.ballot =
    (fun c => c.ballot.handle) from rfl, ← List.map_map, e.authenticated.2.2.2.2, List.map_map]
  exact v.no_duplicates.sublist (List.filter_sublist.map _)

private theorem no_skips {α β : Type} {xs : List α} {f : α → Option β}
    (size : (xs.filterMap f).length = xs.length) :
    (xs.filterMap f).map some = xs.map f := by
  induction xs with
  | nil => rfl
  | cons a xs ih =>
    cases h : f a with
    | none =>
      simp only [List.filterMap_cons, h, List.length_cons] at size
      have := List.length_filterMap_le f xs
      omega
    | some b =>
      simp only [List.filterMap_cons, h, List.length_cons, Nat.succ.injEq] at size
      simp [h, ih size]

/-- Locate every factor of the encrypted product at the same group index
    and column in its signed part. The proof uses the actual canonical
    bytes, without an injectivity assumption about the part digest. -/
theorem GroupEvidence.ciphertext (e : GroupEvidence t ri gi out reported)
    {j n i : Nat} {ct : Cipher} (claimed : reported.2[j]? = some n)
    (found : (e.matrix.filterMap (·[j]?))[i]? = some ct) :
    ∃ row, e.matrix[i]? = some row ∧ row[j]? = some ct ∧
      ∃ s : SignedInput e i row, ∃ columns proofs limit text encoded,
        s.signed.raw = Cbor.encode (.array [.text out.contest.val, .array columns,
          .array proofs, limit, text]) ∧
        columns[j]? = some encoded ∧ ContestProof.readColumn encoded = .ok ct := by
  obtain ⟨_, _, matrix, decoded, height, _⟩ := SumAggregate.aggregate_ok e.product
  have same := Except.ok.inj (decoded.symm.trans e.decoded)
  subst matrix
  have paired := no_skips ((e.column claimed).1.trans (height.trans e.size).symm)
  have atSlot := congrArg (fun ys => ys[i]?) paired
  simp only [List.getElem?_map, found, Option.map_some] at atSlot
  obtain ⟨row, hit, column⟩ := Option.map_eq_some_iff.mp atSlot.symm
  obtain ⟨s⟩ := e.signed_row hit
  obtain ⟨_, columns, proofs, limit, text, bytes, mapped⟩ := SumAggregate.read_ok s.read
  obtain ⟨encoded, atColumn, read⟩ := mapM_source mapped column
  rw [e.authenticated.2.2.2.1] at bytes
  exact ⟨row, hit, column, s, columns, proofs, limit, text, encoded,
    s.part.symm.trans bytes, atColumn, read⟩

/-- Includes contests with no remaining contributions. A selected ballot
    with a voided part contributes nothing to this contest's turnout. -/
theorem Checked.turnout (t : Checked v x) {i : Nat} (hit : t.results[i]? = some out) :
    (out.groups.map (fun g => g.1.ballots)).sum =
      (v.selected.filter (AmendedSum.participates out.contest)).length := by
  obtain ⟨_, _, row, rfl⟩ := t.checked.atIndex hit
  simpa only [Tally.result, List.map_map, Function.comp_def] using row.grouped.turnout

end SafeVote.Format2.AmendedTally
