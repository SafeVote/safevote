import SafeVote.Format2.SumCollect
import SafeVote.Format2.Tally

/-! # From an indexed sum result to its signed group and encrypted inputs

The first index is in the tally suffix, not in definition order. The
second is the signed group index used in the share challenges. The
arithmetic conclusion explicitly assumes openings and honest factors. -/

namespace SafeVote.Format2.Tally
open Profile

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}
  {v : Lifecycle.Checked d code base} {x : TallyLog.Input}

theorem Rows.atIndex {state : Sig.Keccak.Shake256} {rows : List TallyLog.Row}
    {outputs : List Result} (all : Rows v state rows outputs) {i : Nat} {out : Result}
    (found : outputs[i]? = some out) :
    ∃ r, rows[i]? = some r ∧
      ∃ verified : Verified v ((rows.take i).foldl TallyLog.advance state) r,
        out = result verified.signed.body verified.unknown := by
  induction all generalizing i with
  | nil => simp at found
  | cons ok tail ih =>
    cases i with
    | zero => exact ⟨_, rfl, ok, (Option.some.inj found).symm⟩
    | succ i => exact ih (i := i) found

theorem Groups.atIndex {params : Parameters} {shape : ContestShape} {gs : List CountRow.Group}
    {columns : List (List Cipher)} {start : Nat} (checked : Groups params shape start gs columns)
    {i : Nat} {g : CountRow.Group} {cs : List Cipher}
    (group : gs[i]? = some g) (output : columns[i]? = some cs) :
    Nonempty (Opened params shape (start + i) g cs) := by
  induction checked generalizing i with
  | nil => simp at group
  | @cons start first rest col cols opened tail ih =>
    cases i with
    | zero =>
      cases Option.some.inj group
      cases Option.some.inj output
      exact opened
    | succ i =>
      rw [show start + (i + 1) = start + 1 + i by omega]
      exact ih (i := i) group output

/-- The exact witness for a returned group. The matrix is reconstructed
    from the selected parts, and the aggregate and guardian checks use the
    very same column vector. All this evidence is obtained in Prop. -/
structure GroupEvidence (t : Checked v x) (ri gi : Nat) (out : Result)
    (reported : SumGroups.Group × List Nat) where
  returned : t.results[ri]? = some out
  found : out.groups[gi]? = some reported
  source : TallyLog.Row
  located : x.rows[ri]? = some source
  verified : Verified v ((x.rows.take ri).foldl TallyLog.advance (TallyLog.start v)) source
  result_eq : out = result verified.signed.body verified.unknown
  shares : List SumShares.Share
  signed : verified.signed.body.groups[gi]? = some ⟨reported.1, reported.2, shares⟩
  columns : List Cipher
  computed : verified.grouped.outputs[gi]? = some columns
  size : (SumInput.parts verified.grouped.inputs reported.1).length = reported.1.ballots
  product : SumAggregate.aggregate verified.grouped.contest.shape
    (SumInput.parts verified.grouped.inputs reported.1) = .ok columns
  opened : Opened (parameters v) verified.grouped.contest.shape gi
    ⟨reported.1, reported.2, shares⟩ columns
  matrix : List (List Cipher)
  decoded : (SumInput.parts verified.grouped.inputs reported.1).mapM
    (SumAggregate.read verified.grouped.contest.shape) = .ok matrix

variable {ri gi : Nat} {out : Result} {reported : SumGroups.Group × List Nat}

theorem Checked.atGroup (t : Checked v x) (returned : t.results[ri]? = some out)
    (found : out.groups[gi]? = some reported) :
    Nonempty (GroupEvidence t ri gi out reported) := by
  obtain ⟨source, loc, ok, rfl⟩ := t.checked.atIndex returned
  have signed := found
  simp only [result, List.getElem?_map] at signed
  obtain ⟨⟨group, totals, shares⟩, atGroup, rfl⟩ := Option.map_eq_some_iff.mp signed
  have cell : (ok.signed.body.groups.map CountRow.Group.group)[gi]? = some group := by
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
    (x.entries base)[base.snapshot.rows.length + ri]? =
      some (LogEntry.codec.encode e.verified.entry) ∧
    e.source.body = CountRow.codec.encode e.verified.signed.body ∧
    e.verified.entry.id.val = sha (CountRow.signingInput 1 code e.verified.signed.body) ∧
    e.verified.grouped.contest.shape.id = out.contest ∧
    SumInput.collect v out.contest = .ok e.verified.grouped.inputs := by
  have bound := CountRow.bind_ok e.verified.signed.bound
  refine ⟨?_, bound.2.2.2.1, bound.2.2.2.2.2.1, ?_, ?_⟩
  · rw [TallyLog.Input.entries, List.getElem?_append_right (by simp), List.length_map,
      Nat.add_sub_cancel_left, List.getElem?_map, e.located]
    exact congrArg some (LogEntry.decode_ok e.verified.decoded).1
  · rw [congrArg Result.contest e.result_eq]
    have same := List.find?_some e.verified.grouped.declared
    exact eq_of_beq same
  · rw [congrArg Result.contest e.result_eq]
    exact e.verified.grouped.derived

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
    ds.length = d.election.authorities.threshold.toNat ∧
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
    ∃ key f, v.admitted.result.keys.shareBytes[share.1.toNat - 1]? = some key ∧
      share.2[j]? = some f ∧ SumShares.valid f = true ∧
      (SumShares.response f).c = SumShares.Scope.challenge
        ⟨code, v.canvass.body.root, out.contest, gi.toUInt64, j.toUInt64, share.1⟩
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
      openings.map fun x => int4096.lifted v.admitted.result.keys.joint x.1 x.2)
    (small : (openings.map Prod.snd).sum < q)
    (degree : rest.length < d.election.authorities.threshold.toNat)
    (members : ∀ x ∈ rest, member x = true)
    (honest : ∀ p ∈ (SumShares.indices e.shares).zip
        ((SumShares.factors e.shares).filterMap (·[j]?)),
      int4096.HonestShare (v.admitted.result.keys.joint :: rest) p.1
        (int4096.product (e.matrix.filterMap (·[j]?))) p.2) :
    openings.length = reported.1.ballots ∧ n = (openings.map Prod.snd).sum := by
  have hj : j < e.verified.grouped.contest.shape.columns :=
    e.opened.width ▸ (List.getElem?_eq_some_iff.mp claimed).choose
  obtain ⟨_, aggregate, factors, _⟩ := e.column claimed
  obtain ⟨length, lifted⟩ := SumAggregate.aggregate_lifted e.product e.decoded hj
    v.admitted.result.keys.member encrypted
  rw [Option.some.inj (aggregate.symm.trans lifted)] at honest
  exact ⟨length.trans e.size,
    e.opened.honest_total lifted claimed small degree members factors honest⟩

/-- The total number of ballots across the published groups is exactly
    the number of selected voters whose registered style contains this
    contest. This covers an empty contest without requiring any opening. -/
theorem Checked.turnout (t : Checked v x) (out : Result) (mem : out ∈ t.results) :
    (out.groups.map (fun g => g.1.ballots)).sum =
      (v.counted.filter (SumInput.participates v out.contest)).length := by
  obtain ⟨_, _, _, ok, rfl⟩ := t.checked.authenticated mem
  have total := ok.grouped.total
  have ordered := congrArg List.length ok.grouped.ordered
  simp only [List.length_map] at ordered
  simpa only [result, List.map_map, Function.comp_def] using total.trans ordered

end SafeVote.Format2.Tally
