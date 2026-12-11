import SafeVote.Format2.OpenTally
import SafeVote.Format2.GroupPartition
import SafeVote.Format2.TallySound

/-! # Sum-path evidence for every verified open count

Both paths use the same signed election and canvass. The matching sum row is
inside the complete witnessed suffix, even though its sum-only prefix has no
checkpoint of its own. The declared partition covers every participating
counted ballot exactly once. -/
namespace SafeVote.Format2.OpenTally
open Profile Cbor

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
  {v : Lifecycle.Checked d code base} {x : Input}

/-- An open report's signed sum row, its exact position in the witnessed log,
    and the relation between its signed groups and the counted ballots. -/
structure SumContribution (r : WitnessedReports.SignedCount d.election.authorities code)
    (v : Lifecycle.Checked d code base) (x : Input) where
  index : Nat
  source : TallyLog.Row
  located : x.sums[index]? = some source
  verified : Tally.Verified v ((x.sums.take index).foldl TallyLog.advance (TallyLog.start v)) source
  entry : (x.log.entries base)[base.snapshot.rows.length + index]? =
    some (LogEntry.codec.encode verified.entry)
  canonical : source.body = CountRow.codec.encode verified.signed.body
  contest : verified.signed.body.contestId = r.signed.body.contestId
  columns : ∀ j (hj : j < r.signed.body.totals.val.length), r.signed.body.totals.val[j].toNat =
    (verified.signed.body.groups.map (fun g => g.totals[j]?.getD 0)).sum
  widths : ∀ g ∈ verified.signed.body.groups, g.totals.length = r.signed.body.totals.val.length
  sourceFor : ∀ c ∈ verified.grouped.inputs, SumInput.Source v r.signed.body.contestId c
  partition : ((verified.signed.body.groups.flatMap fun g =>
    verified.grouped.inputs.filter (fun c => g.group.cells.contains c.cell)).map
      SumInput.Contribution.ballot).Perm (v.counted.filter (SumInput.participates v r.signed.body.contestId))

/-- Every accepted open report has a corresponding authenticated sum source.
    The signed column agreement and ballot partition need no honesty or
    randomness assumption and also cover a contest with zero turnout. -/
theorem Checked.sum_contributions (ok : Checked v x)
    {r : WitnessedReports.SignedCount d.election.authorities code} (mem : r ∈ ok.reports) :
    Nonempty (SumContribution r v x) := by
  obtain ⟨a⟩ := ok.agreed r.signed.body (List.mem_map_of_mem (f := (·.signed.body)) mem)
  obtain ⟨ri,atSum⟩ := List.mem_iff_getElem?.mp a.covered
  obtain ⟨row,located,verified,projected⟩ := ok.sums.checked.atIndex atSum
  have contest : verified.signed.body.contestId = r.signed.body.contestId := by
    simpa only [projected,Tally.result] using a.same
  have perm := verified.grouped.grouped_perm.map SumInput.Contribution.ballot
  rw [verified.grouped.ordered] at perm
  refine ⟨⟨ri,row,located,verified,?_,(CountRow.bind_ok verified.signed.bound).2.2.2.1,
    contest,?_,?_,?_,?_⟩⟩
  · have bound := (List.getElem?_eq_some_iff.mp located).choose
    rw [TallyLog.Input.entries, List.getElem?_append_right (by simp), List.length_map,
      Nat.add_sub_cancel_left, List.getElem?_map]
    simp only [Input.log, List.append_assoc, List.getElem?_append_left bound, located, Option.map_some]
    exact congrArg some (LogEntry.decode_ok verified.decoded).1
  · intro j hj
    have cols := a.recomputed.columns
    have bound : j < a.recomputed.totals.columns.length := by rw [← cols,List.length_map]; exact hj
    have eq := a.compared.column j bound
    simpa only [← cols,List.getElem_map,projected,Tally.result,List.map_map,Function.comp_def] using eq
  · intro g hg
    have inSum : (g.group,g.totals) ∈ a.sum.groups := by
      rw [projected]; exact List.mem_map_of_mem hg
    simpa only [← a.recomputed.columns,List.length_map] using a.compared.widths _ inSum
  · rw [← contest]; exact fun _ hc => verified.grouped.source hc
  · simpa only [List.flatMap_map,contest] using perm

variable {r : WitnessedReports.SignedCount d.election.authorities code}

/-- Witness assumptions for one binary column. Openings are in the order of
    the group's collected signed parts. Honest factors refer to this group's
    signed roster indices and the same election sharing commitments. -/
structure HonestColumn (e : SumContribution r v x) (g : CountRow.Group) (j : Nat)
    (openings : List (Nat × Nat)) (rest : List Nat) : Prop where
  encrypted : ∀ matrix, (SumInput.parts e.verified.grouped.inputs g.group).mapM
      (SumAggregate.read e.verified.grouped.contest.shape) = .ok matrix →
    matrix.filterMap (·[j]?) = openings.map fun o =>
      int4096.lifted v.admitted.result.keys.joint o.1 o.2
  small : (openings.map Prod.snd).sum < q
  shares : ∀ p ∈ (SumShares.indices g.shares).zip ((SumShares.factors g.shares).filterMap (·[j]?)),
    int4096.HonestShare (v.admitted.result.keys.joint :: rest) p.1
      (int4096.lifted v.admitted.result.keys.joint (openings.map Prod.fst).sum
        (openings.map Prod.snd).sum) p.2

/-- An accepted open column is the sum of plaintext marks across all its
    reporting groups, given openings of their selected ciphertexts and honest
    threshold factors. Each group supplies one opening per participating
    ballot occurrence. The empty partition contributes zero. -/
theorem SumContribution.honest_column (e : SumContribution r v x)
    (j : Nat) (hj : j < r.signed.body.totals.val.length)
    (openings : CountRow.Group → List (Nat × Nat)) (rest : List Nat)
    (degree : rest.length < d.election.authorities.threshold.toNat)
    (members : ∀ a ∈ rest, member a = true)
    (witness : ∀ g ∈ e.verified.signed.body.groups, HonestColumn e g j (openings g) rest) :
    r.signed.body.totals.val[j].toNat =
      (e.verified.signed.body.groups.flatMap fun g => (openings g).map Prod.snd).sum ∧
    ∀ g ∈ e.verified.signed.body.groups, (openings g).length = g.group.ballots := by
  have groupTotal (g : CountRow.Group) (hg : g ∈ e.verified.signed.body.groups) :
      g.totals[j]?.getD 0 = ((openings g).map Prod.snd).sum ∧
      (openings g).length = g.group.ballots := by
    obtain ⟨gi, atGroup⟩ := List.mem_iff_getElem?.mp hg
    have position : (e.verified.signed.body.groups.map CountRow.Group.group)[gi]? = some g.group := by
      rw [List.getElem?_map,atGroup]; rfl
    obtain ⟨cols,atCols,size,computed,_⟩ := e.verified.grouped.products.atGroup gi g.group position
    obtain ⟨opened⟩ := e.verified.combined.atIndex atGroup atCols
    have inWidth : j < g.totals.length := (e.widths g hg) ▸ hj
    have claimed := List.getElem?_eq_getElem inWidth
    have shapeWidth : j < e.verified.grouped.contest.shape.columns := opened.width ▸ inWidth
    obtain ⟨_,_,matrix,decoded,_,_⟩ := SumAggregate.aggregate_ok computed
    have w := witness g hg
    obtain ⟨howMany,aggregate⟩ := SumAggregate.aggregate_lifted computed decoded shapeWidth
      v.admitted.result.keys.member (w.encrypted _ decoded)
    obtain ⟨factors,matched,_,_⟩ := opened.column aggregate claimed
    have complete : (SumShares.factors g.shares).filterMap (·[j]?) = factors := by
      simpa [List.filterMap_map,Function.comp_def] using congrArg (List.filterMap id) matched
    have value := opened.honest_total aggregate claimed w.small degree members matched (by
      simpa only [← complete,Tally.parameters] using w.shares)
    exact ⟨by simpa only [claimed,Option.getD_some] using value,howMany.trans size⟩
  refine ⟨?_,fun g hg => (groupTotal g hg).2⟩
  rw [e.columns j hj, List.map_congr_left (fun g hg => (groupTotal g hg).1)]
  induction e.verified.signed.body.groups with
  | nil => rfl
  | cons g gs ih => simp only [List.map_cons,List.sum_cons,List.flatMap_cons,List.sum_append,ih]

end SafeVote.Format2.OpenTally
