import SafeVote.Format2.ReviewedGuardians

/-! # A wrong reviewed total forces a particular guardian challenge

For a column opened to bits, either the total includes the reviewed mark
or a false equal-log statement for an actual share hit its one possible
challenge for those commitments. The latter is an algebraic condition.
This does not say how likely it is or how to find the false statement. -/
namespace SafeVote.Format2
open Profile Cbor

namespace SumShares

/-- A specific occurrence in the group and the exact transcript hashed by
    the verifier. The forced value uses only the false statement and its
    commitment bytes. It does not depend on the hash function. -/
def ForcedFactor (code root : Digest) (contest : Token) (gi j : Nat)
    (keys : ElectionContext.Keys) (shares : List Share) (ct : Cipher) : Prop :=
  ∃ k : Nat, ∃ share key f,
    shares[k]? = some share ∧ share.2[j]? = some f ∧
    gi < 2^64 ∧ j < 2^64 ∧ 1 ≤ share.1.toNat ∧ share.1.toNat ≤ keys.count.toNat ∧
    keys.shareBytes[share.1.toNat - 1]? = some key ∧ valid f = true ∧
    ¬ int4096.SameLog g ct.a (num key) (num f.1) ∧
    let scope : Scope := ⟨code, root, contest, gi.toUInt64, j.toUInt64, share.1⟩
    let commits := int4096.commitments g ct.a (num key) (num f.1) (response f)
    let challenge := int4096.challenge (scope.input key ct f.1 commits)
    (response f).c = challenge ∧
      challenge = int4096.forcedChallenge g ct.a (num key) (num f.1) commits

/-- No factor may shift to the next guardian when projecting a column.
    Preserve the share slot even if two factor values are identical. -/
private theorem recover_slot {shares : List Share} {ds : List Nat} {i d k j : Nat}
    (paired : (factors shares).map (fun fs => fs[j]?) = ds.map some)
    (found : ((indices shares).zip ds)[k]? = some (i,d)) :
    ∃ share f, shares[k]? = some share ∧ share.1.toNat = i ∧
      share.2[j]? = some f ∧ num f.1 = d := by
  obtain ⟨index, value⟩ := List.getElem?_zip_eq_some.mp found
  rw [indices, List.getElem?_map] at index
  obtain ⟨share, entry, guardian⟩ := Option.map_eq_some_iff.mp index
  have atSlot := congrArg (fun xs => xs[k]?) paired
  simp only [factors, List.getElem?_map, entry, value, Option.map_some, Option.some.injEq] at atSlot
  obtain ⟨f, column, same⟩ := Option.map_eq_some_iff.mp atSlot
  exact ⟨share, f, entry, guardian, column, same⟩

/-- The honest-factor premise for the entire column, or a forced hit by
    one of the guardian proofs that actually passed the public check. -/
theorem Checked.honest_or_forced {code root : Digest} {shape : ContestShape}
    {gi threshold ballots j : Nat} {keys : ElectionContext.Keys}
    {columns : List Cipher} {totals ds : List Nat} {shares : List Share} {ct : Cipher}
    (v : Checked code root shape gi keys threshold ballots columns totals shares)
    (atColumn : columns[j]? = some ct)
    (paired : (factors shares).map (fun fs => fs[j]?) = ds.map some) :
    (∀ p ∈ (indices shares).zip ds, ∀ key, keys.shares[p.1 - 1]? = some key →
      int4096.SameLog g ct.a key p.2) ∨
    ForcedFactor code root shape.id gi j keys shares ct := by
  by_cases forced : ForcedFactor code root shape.id gi j keys shares ct
  · exact .inr forced
  left
  rintro ⟨i, d⟩ pair key lookup
  apply Classical.byContradiction
  intro bad
  obtain ⟨k, found⟩ := List.mem_iff_getElem?.mp pair
  obtain ⟨share, f, entry, rfl, atFactor, rfl⟩ := recover_slot paired found
  have present := List.mem_of_getElem? entry
  obtain ⟨raw, factor, registered, used, valid, accepted⟩ := v.proof present atColumn
  cases Option.some.inj (atFactor.symm.trans used)
  change keys.shares[share.1.toNat - 1]? = some key at lookup
  rw [ElectionContext.Keys.shares, List.getElem?_map, registered, Option.map_some] at lookup
  cases Option.some.inj lookup
  have range := v.guardians share present
  have hj : j < shape.columns := v.group.2.2 ▸ (List.getElem?_eq_some_iff.mp atColumn).choose
  apply forced
  refine ⟨k, share, raw, f, entry, atFactor, v.position.1, Nat.lt_trans hj v.position.2,
    range.1, range.2.1, registered, valid, bad, accepted, ?_⟩
  let scope : Scope := ⟨code, root, shape.id, gi.toUInt64, j.toUInt64, share.1⟩
  exact scope.forced (keys.valid raw (List.mem_of_getElem? registered)).2
    (v.members ct (List.mem_of_getElem? atColumn)).1 valid accepted bad

end SumShares

namespace Tally

/-- The disjunction is outside the quantifier over openings: a single
    guardian transcript suffices as the alternative. No bit openings are
    inferred merely from acceptance of a ballot. -/
def ColumnOrForced (params : Parameters) (contest : Token) (gi ballots : Nat)
    (matrix : List (List Cipher)) (shares : List SumShares.Share) (i j n bit : Nat) : Prop :=
  (∀ (before after : List (Nat × Nat)),
    (matrix.take i).filterMap (·[j]?) =
      (before.map fun x => int4096.lifted params.keys.joint x.1 x.2) →
    (matrix.drop (i + 1)).filterMap (·[j]?) =
      (after.map fun x => int4096.lifted params.keys.joint x.1 x.2) →
    (∀ x ∈ before, x.2 < 2) → (∀ x ∈ after, x.2 < 2) →
    before.length + 1 + after.length = ballots ∧
      n = (before.map Prod.snd).sum + bit + (after.map Prod.snd).sum ∧ n ≤ ballots ∧ ballots < q) ∨
  SumShares.ForcedFactor params.code params.canvassRoot contest gi j params.keys shares
    (int4096.product (matrix.filterMap (·[j]?)))

private theorem challenge {params : Parameters} {shape : ContestShape} {contest : Token}
    {gi i j n bit : Nat} {group : CountRow.Group} {columns : List Cipher}
    {matrix : List (List Cipher)}
    (opened : Opened params shape gi group columns) (name : shape.id = contest)
    (atColumn : columns[j]? = some (int4096.product (matrix.filterMap (·[j]?))))
    (paired : (SumShares.factors group.shares).map (fun fs => fs[j]?) =
      ((SumShares.factors group.shares).filterMap (·[j]?)).map some)
    (total : GuardianColumn params.keys group.group.ballots matrix group.shares i j n bit) :
    ColumnOrForced params contest gi group.group.ballots matrix group.shares i j n bit := by
  rcases opened.honest_or_forced atColumn paired with honest | forced
  · exact .inl (fun before after left right low high =>
      total before after left right low high honest)
  · exact .inr (name ▸ forced)

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}
  {v : Lifecycle.Checked d code base} {x : TallyLog.Input} {t : Checked v x}
  {ri gi i j n bit : Nat} {out : Result} {reported : SumGroups.Group × List Nat}

/-- Apply to the column returned by IncludesMark.bit_total for the ordinary
    signed count. The challenge uses the authenticated canvass root. -/
theorem GroupEvidence.reviewed_or_forced (e : GroupEvidence t ri gi out reported)
    (claimed : reported.2[j]? = some n)
    (total : BitColumn v.admitted.result.keys.joint d.election.authorities.threshold.toNat
      reported.1.ballots e.matrix e.shares i j n bit) :
    ColumnOrForced (parameters v) out.contest gi reported.1.ballots e.matrix e.shares i j n bit := by
  obtain ⟨_, atColumn, paired, _⟩ := e.column claimed
  exact challenge (params := parameters v) (group := ⟨reported.1, reported.2, e.shares⟩)
    e.opened e.authenticated.2.2.2.1 atColumn paired (e.reviewed_bits total)

end Tally

namespace AmendedTally
variable {mode : Definition.Mode} {pin code : Digest} {base : AmendedCanvass.Input}
  {v : AmendedCanvass.Checked mode pin code base} {x : TallyLog.Input} {t : Checked v x}
  {ri gi i j n bit : Nat} {out : Tally.Result} {reported : SumGroups.Group × List Nat}

/-- Apply to the surviving column returned by NamedColumn.bit_total in the
    amended record. Both the contest and the group come from that record. -/
theorem GroupEvidence.reviewed_or_forced (e : GroupEvidence t ri gi out reported)
    (claimed : reported.2[j]? = some n)
    (total : Tally.BitColumn v.audit.timeline.ceremony.keys.joint
      v.audit.timeline.start.checked.election.authorities.threshold.toNat
      reported.1.ballots e.matrix e.shares i j n bit) :
    Tally.ColumnOrForced (parameters v) out.contest gi reported.1.ballots
      e.matrix e.shares i j n bit := by
  obtain ⟨_, atColumn, paired, _⟩ := e.column claimed
  exact Tally.challenge (params := parameters v) (group := ⟨reported.1, reported.2, e.shares⟩)
    e.opened e.authenticated.2.2.2.1 atColumn paired (e.reviewed_bits total)

end AmendedTally
end SafeVote.Format2
