import SafeVote.Format2.RecountCap

/-! # Every published integer sum column
A successful packet check ties the report to its signed count rows. For each
column, either the reported number counts the selected encryptions of one,
or an actual ballot or guardian transcript hit its forced challenge. This
statement needs neither a distinguished reviewed ballot nor secret openings. -/
namespace SafeVote.Format2
open Profile Cbor

private theorem unique_body {a : Authorities.Block} {code : Digest} {entry : LogEntry} {raw : Bytes}
    (checked : CountRow.Checked a 1 code entry raw) {other : CountRow.Body} :
    raw = CountRow.codec.encode other ↔ checked.body = other := by
  have same := (CountRow.bind_ok checked.bound).2.2.2.1
  refine ⟨fun encoded => CountRow.codec.encode_injective ?_ (same.symm.trans encoded), ?_⟩
  · rw [← same]
    have ok := checked.bound
    unfold CountRow.bind at ok
    split at ok
    · cases ok
    split at ok
    · cases ok
    split at ok
    · cases ok
    next h => exact Nat.lt_of_le_of_lt (Nat.le_of_not_gt h) (by decide : CountRow.maxBytes < 2^64)
  · rintro rfl
    exact same

private theorem turnout {b : CountRow.Body} {gi : Nat} {group : CountRow.Group}
    (signed : b.groups[gi]? = some group) : group.group.ballots < q := by
  rw [CountRow.Body.groups, List.getElem?_map] at signed
  obtain ⟨raw, _, rfl⟩ := Option.map_eq_some_iff.mp signed
  exact Nat.lt_trans raw.ballots.toNat_lt (by rw [q_value]; decide)

namespace Tally

/-- Each exception refers to the group and column actually included in the
    reported total, with the signed part's original ballot context. -/
def ColumnFinding (p : Parameters) (contest : Token) (gi j n : Nat)
    (matrix : List (List Cipher)) (shares : List SumShares.Share) (hit : Nat → Cipher → Prop) : Prop :=
  let selected := matrix.filterMap (·[j]?)
  ((∀ ct ∈ selected, int4096.EncryptsBit p.keys.joint ct) ∧
    n = int4096.ones p.keys.joint selected) ∨
    SumShares.ForcedFactor p.code p.canvassRoot contest gi j p.keys shares (int4096.product selected) ∨
    ∃ k row ct, matrix[k]? = some row ∧ row[j]? = some ct ∧ hit k ct

private theorem full_column {p : Parameters} {shape : ContestShape} {gi j n : Nat}
    {group : CountRow.Group} {columns : List Cipher} {matrix : List (List Cipher)}
    {hit : Nat → Cipher → Prop} (checked : Opened p shape gi group columns)
    (binary : shape.bound = 1) (size : group.group.ballots < q)
    (keys : CeremonyKeys.ShareKeys p.keys p.threshold)
    (length : (matrix.filterMap (·[j]?)).length = group.group.ballots)
    (product : columns[j]? = some (int4096.product (matrix.filterMap (·[j]?))))
    (paired : (SumShares.factors group.shares).map (fun fs => fs[j]?) =
      ((SumShares.factors group.shares).filterMap (·[j]?)).map some)
    (claimed : group.totals[j]? = some n)
    (bit : ∀ {k row ct}, matrix[k]? = some row → row[j]? = some ct →
      int4096.EncryptsUpTo p.keys.joint ct 1 ∨ hit k ct) :
    ColumnFinding p shape.id gi j n matrix group.shares hit := by
  by_cases bad : ∃ k row ct, matrix[k]? = some row ∧ row[j]? = some ct ∧ hit k ct
  · exact .inr (.inr bad)
  have bits : ∀ ct ∈ matrix.filterMap (·[j]?), int4096.EncryptsBit p.keys.joint ct := by
    intro ct mem
    obtain ⟨row, mem, cell⟩ := List.mem_filterMap.mp mem
    obtain ⟨k, pos⟩ := List.mem_iff_getElem?.mp mem
    exact Suite.encryptsBit_iff.mpr ((bit pos cell).resolve_right fun h => bad ⟨k, row, ct, pos, cell, h⟩)
  rcases checked.honest_or_forced product paired with honest | forced
  · refine .inl ⟨bits, ?_⟩
    obtain ⟨rest, degree, members, registered⟩ := keys
    have count : (SumShares.indices group.shares).length = p.threshold := by
      simpa [SumShares.indices] using checked.quorum.2.2
    have combined := checked.combined
    rw [binary, Nat.mul_one] at combined
    apply int4096_laws.columns_sound p.keys.member members _ _ (by omega) size combined
      product bits (Nat.le_of_eq length) paired _ claimed
    · intro i found
      obtain ⟨s, _, rfl⟩ := List.mem_map.mp found
      exact Nat.lt_trans s.1.toNat_lt (by rw [show int4096.q = q from rfl, q_value]; decide)
    · exact List.nodup_iff_pairwise_ne.mpr (checked.ordered.imp Nat.ne_of_lt)
    · rintro ⟨i, f⟩ pair
      obtain ⟨s, mem, rfl⟩ := List.mem_map.mp (List.of_mem_zip pair).1
      obtain ⟨lo, hi, _⟩ := checked.guardians s mem
      exact honest _ pair _ (registered _ lo hi)
  · exact .inr (.inl forced)

end Tally

namespace TallyReport

def SoundColumns {mode pin code} (view : View mode pin code) : Prop :=
  ∀ {ri gi j n out group}, view.tally.results[ri]? = some out → out.groups[gi]? = some group →
    group.2[j]? = some n → ∃ e : Tally.GroupEvidence view.tally ri gi out group,
      (∀ other, e.source.body = CountRow.codec.encode other ↔ e.verified.signed.body = other) ∧
      e.shares.length = view.definition.election.authorities.threshold.toNat ∧
      (SumShares.indices e.shares).Pairwise (· < ·) ∧
      group.2.sum ≤ group.1.ballots * e.verified.grouped.contest.shape.votesAllowed ∧
      (∀ i row, e.matrix[i]? = some row →
        int4096.ones view.closed.admitted.result.keys.joint row ≤ e.verified.grouped.contest.shape.votesAllowed ∨
        (∃ col ct, row[col]? = some ct ∧ e.SelectionHit col i ct) ∨ e.AggregateHit i row) ∧
      Tally.ColumnFinding (Tally.parameters view.closed) out.contest gi j n e.matrix e.shares
        (e.SelectionHit j)

theorem View.sound_columns {mode pin code} (view : View mode pin code) : SoundColumns view := by
  intro ri gi j n out group pos atGroup claimed
  obtain ⟨e⟩ := view.tally.atGroup pos atGroup
  let v := view.closed
  have rule := ((Definition.parse_shape_sources view.definition.parsed).1
    _ (List.mem_of_find?_eq_some e.verified.grouped.declared)).2
  refine ⟨e, fun _ => unique_body e.verified.signed, e.opened.quorum.2.2, e.opened.ordered,
    e.opened.reported_cap rule.binary rule.unranked, fun _ _ => e.row_cap, ?_⟩
  obtain ⟨length, product, paired, _⟩ := e.column claimed
  rw [← e.authenticated.2.2.2.1]
  exact Tally.full_column (p := Tally.parameters v) (group := ⟨group.1, group.2, e.shares⟩)
    e.opened rule.binary (turnout e.signed) (Ceremony.replayed_keys v.admitted.replayed)
    length product paired claimed (e.bit_or_hit claimed)

/-- Start from the actual serialized packet and successful public report. All
    indexed totals in the exact rendered result satisfy the column finding. -/
theorem check_sound {mode : UInt32} {p c : Digest} {packet : Bytes} {text : String}
    (accepted : check mode p.val c.val packet = .ok text) :
    ∃ view : View (if mode == 0 then .test else .live) p c,
      read _ p c packet = .ok view ∧
      text = TallyReport.report view.tally.anchored.log.checkpoint
        view.closed.canvass.body.root view.closed.counted.length
        view.closed.votingUnknown view.closed.canvassUnknown view.tally.results ∧
      SoundColumns view := by
  unfold check at accepted
  obtain ⟨_, _, accepted⟩ := Profile.Checked.bind_ok.mp accepted
  obtain ⟨pin, hp, accepted⟩ := Profile.Checked.bind_ok.mp accepted
  obtain ⟨code, hc, accepted⟩ := Profile.Checked.bind_ok.mp accepted
  change DefinitionReport.digest p.val = .ok pin at hp
  change DefinitionReport.digest c.val = .ok code at hc
  have digestEq (d : Digest) : DefinitionReport.digest d.val = .ok d := by
    simp [DefinitionReport.digest, d.property]
  rw [digestEq p] at hp
  rw [digestEq c] at hc
  cases hp
  cases hc
  obtain ⟨view, parsed, done⟩ := Profile.Checked.bind_ok.mp accepted
  exact ⟨view, parsed, (Profile.Checked.pure_ok.mp done).symm, view.sound_columns⟩

end TallyReport

namespace AmendedTally

def SoundColumns {mode pin code} (view : View mode pin code) : Prop :=
  ∀ {ri gi j n out group}, view.tally.results[ri]? = some out → out.groups[gi]? = some group →
    group.2[j]? = some n → ∃ e : GroupEvidence view.tally ri gi out group,
      (∀ other, e.source.body = CountRow.codec.encode other ↔ e.verified.auth.signed.body = other) ∧
      e.shares.length = view.closed.audit.timeline.start.checked.election.authorities.threshold.toNat ∧
      (SumShares.indices e.shares).Pairwise (· < ·) ∧
      group.2.sum ≤ group.1.ballots * e.verified.grouped.contest.shape.votesAllowed ∧
      (∀ i row, e.matrix[i]? = some row →
        int4096.ones view.closed.audit.timeline.ceremony.keys.joint row ≤ e.verified.grouped.contest.shape.votesAllowed ∨
        (∃ col ct, row[col]? = some ct ∧ e.SelectionHit col i ct) ∨ e.AggregateHit i row) ∧
      Tally.ColumnFinding (parameters view.closed) out.contest gi j n e.matrix e.shares
        (e.SelectionHit j)

theorem View.sound_columns {mode pin code} (view : View mode pin code) : SoundColumns view := by
  intro ri gi j n out group pos atGroup claimed
  obtain ⟨e⟩ := view.tally.atGroup pos atGroup
  let v := view.closed
  have rule := ((Definition.parse_shape_sources v.audit.timeline.view.current.checked.parsed).1
    _ (List.mem_of_find?_eq_some e.verified.grouped.declared)).2
  refine ⟨e, fun _ => unique_body e.verified.auth.signed, e.opened.quorum.2.2, e.opened.ordered,
    e.opened.reported_cap rule.binary rule.unranked, fun _ _ => e.row_cap, ?_⟩
  obtain ⟨length, product, paired, _⟩ := e.column claimed
  rw [← e.authenticated.2.2.2.1]
  exact Tally.full_column (p := AmendedTally.parameters v) (group := ⟨group.1, group.2, e.shares⟩)
    e.opened rule.binary (turnout e.signed)
    (Ceremony.replayed_keys (DefinitionTimeline.replay_facts v.audit.replayed).2.2.1)
    length product paired claimed (e.bit_or_hit claimed)

/-- Start from the actual serialized packet and successful public report. All
    indexed totals in the exact rendered result satisfy the column finding. -/
theorem check_sound {mode : UInt32} {p c : Digest} {packet : Bytes} {text : String}
    (accepted : check mode p.val c.val packet = .ok text) :
    ∃ view : View (if mode == 0 then .test else .live) p c,
      read _ p c packet = .ok view ∧
      text = TallyReport.report view.tally.anchored.log.checkpoint
        view.closed.certified.canvass.body.root view.closed.selected.length
        view.closed.certified.votingUnknown view.closed.certified.canvassUnknown view.tally.results ∧
      SoundColumns view := by
  unfold check at accepted
  obtain ⟨_, _, accepted⟩ := Profile.Checked.bind_ok.mp accepted
  obtain ⟨pin, hp, accepted⟩ := Profile.Checked.bind_ok.mp accepted
  obtain ⟨code, hc, accepted⟩ := Profile.Checked.bind_ok.mp accepted
  have digestEq (d : Digest) : DefinitionReport.digest d.val = .ok d := by
    simp [DefinitionReport.digest, d.property]
  rw [digestEq p] at hp
  rw [digestEq c] at hc
  cases hp
  cases hc
  obtain ⟨view, parsed, done⟩ := Profile.Checked.bind_ok.mp accepted
  exact ⟨view, parsed, (Profile.Checked.pure_ok.mp done).symm, view.sound_columns⟩

end AmendedTally

end SafeVote.Format2
