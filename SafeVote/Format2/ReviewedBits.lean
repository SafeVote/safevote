import SafeVote.Format2.AmendedEpoch

/-! # A reviewed bit cannot wrap a signed group total

The count binds turnout as an unsigned 64-bit integer. The checked column has
exactly that many entries. The reviewed opening comes from the draft, while the
other openings still have to be supplied and shown to be bits. -/
namespace SafeVote.Format2
open Profile Cbor SumInput

namespace Tally

private theorem sum_bits {xs : List (Nat × Nat)} (bits : ∀ x ∈ xs, x.2 < 2) :
    (xs.map Prod.snd).sum ≤ xs.length := by
  induction xs with
  | nil => exact Nat.le_refl 0
  | cons x xs ih =>
    have bit := bits x List.mem_cons_self
    have tail := ih (fun y h => bits y (List.mem_cons_of_mem _ h))
    rw [List.map_cons, List.sum_cons, List.length_cons]
    omega

/-- The group size used in the bound belongs to the very same signed row
    and counts the whole column, including the distinguished occurrence. -/
theorem bit_sum_lt_order {body : CountRow.Body} {group : CountRow.Group} {gi : Nat}
    {key bit i j : Nat} {matrix : List (List Cipher)} {row : List Cipher}
    {before after : List (Nat × Nat)}
    (signed : body.groups[gi]? = some group)
    (column : (matrix.filterMap (·[j]?)).length = group.group.ballots)
    (atRow : matrix[i]? = some row) (atCell : row[j]?.isSome = true)
    (left : (matrix.take i).filterMap (·[j]?) = before.map fun x => int4096.lifted key x.1 x.2)
    (right : (matrix.drop (i + 1)).filterMap (·[j]?) = after.map fun x => int4096.lifted key x.1 x.2)
    (low : ∀ x ∈ before, x.2 < 2) (mark : bit < 2) (high : ∀ x ∈ after, x.2 < 2) :
    let total := (before.map Prod.snd).sum + bit + (after.map Prod.snd).sum
    total ≤ group.group.ballots ∧ group.group.ballots < q := by
  have count : before.length + 1 + after.length = group.group.ballots := by
    obtain ⟨ct, found⟩ := Option.isSome_iff_exists.mp atCell
    conv at column => lhs; arg 1; arg 2; rw [← List.take_append_drop (i + 1) matrix]
    rw [List.take_add_one, atRow, List.filterMap_append, List.filterMap_append, left, right] at column
    simpa only [List.length_append, List.length_map, Option.toList_some, List.filterMap_cons,
      found, List.filterMap_nil, List.length_singleton] using column
  constructor
  · have first := sum_bits low
    have last := sum_bits high
    omega
  · rw [CountRow.Body.groups, List.getElem?_map] at signed
    obtain ⟨raw, _, rfl⟩ := Option.map_eq_some_iff.mp signed
    exact Nat.lt_trans raw.ballots.toNat_lt (by rw [q_value]; decide)

/-- The honest-share and opening premises remain. There is no separate
    numerical bound on the sum or on the number of openings. -/
def BitColumn (key threshold ballots : Nat) (matrix : List (List Cipher))
    (shares : List SumShares.Share) (i j n bit : Nat) : Prop :=
  ∀ (before after : List (Nat × Nat)) (rest : List Nat),
    (matrix.take i).filterMap (·[j]?) = (before.map fun x => int4096.lifted key x.1 x.2) →
    (matrix.drop (i + 1)).filterMap (·[j]?) = (after.map fun x => int4096.lifted key x.1 x.2) →
    (∀ x ∈ before, x.2 < 2) → (∀ x ∈ after, x.2 < 2) →
    rest.length < threshold →
    (∀ x ∈ rest, member x = true) →
    (∀ p ∈ (SumShares.indices shares).zip ((SumShares.factors shares).filterMap (·[j]?)),
      int4096.HonestShare (key :: rest) p.1 (int4096.product (matrix.filterMap (·[j]?))) p.2) →
    before.length + 1 + after.length = ballots ∧
      n = (before.map Prod.snd).sum + bit + (after.map Prod.snd).sum ∧ n ≤ ballots ∧ ballots < q

private theorem MarkedColumn.bits {body : CountRow.Body} {group : CountRow.Group} {gi : Nat}
    {key threshold i j n bit : Nat} {matrix : List (List Cipher)} {row : List Cipher}
    (signed : body.groups[gi]? = some group)
    (checked : MarkedColumn key threshold group.group.ballots matrix group.shares i j n bit)
    (column : (matrix.filterMap (·[j]?)).length = group.group.ballots)
    (atRow : matrix[i]? = some row) (atCell : row[j]?.isSome = true) (mark : bit < 2) :
    BitColumn key threshold group.group.ballots matrix group.shares i j n bit := by
  intro before after rest left right low high degree members honest
  obtain ⟨le, small⟩ := bit_sum_lt_order signed column atRow atCell left right low mark high
  obtain ⟨count, total⟩ := checked before after rest left right
    (Nat.lt_of_le_of_lt le small) degree members honest
  exact ⟨count, total, total.symm ▸ le, small⟩

end Tally

variable {pin code : Digest} {s : Pending.Saved} {part : Bytes} {j : Nat}
  {id : Token} {r : ChoiceWire.Contest}

/-- Apply to the occurrence in Position.reviewed_total_pinned. The
    distinguished plaintext is the review's membership test. Only the
    other rows need bit openings. Keep the attachment collision alternative. -/
theorem TallyReport.View.IncludesMark.bit_total
    {f : TallyReport.View .test pin code} {contest : Token} {nonce : Nat}
    (included : f.IncludesMark s contest part j nonce (if id ∈ r.selected.val then 1 else 0)) :
    let bit := if id ∈ r.selected.val then 1 else 0
    (∃ ri gi out reported, ∃ e : Tally.GroupEvidence f.tally ri gi out reported,
      ∃ k : Nat, ∃ c : Contribution, ∃ row : List Cipher, ∃ n : Nat,
        out.contest = contest ∧
        (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[k]? =
          some c ∧ c.ballot.position = s.position ∧ c.ballot.tracker = s.tracker.val ∧
        c.ballot ∈ f.closed.counted ∧ c.part = part ∧
        e.matrix[k]? = some row ∧
        row[j]? = some (int4096.lifted f.closed.admitted.result.keys.joint nonce bit) ∧
        reported.2[j]? = some n ∧
        Tally.BitColumn f.closed.admitted.result.keys.joint
          f.definition.election.authorities.threshold.toNat
          reported.1.ballots e.matrix e.shares k j n bit) ∨
    ∃ item, f.base.snapshot.ballots[Audit.headerIndex f.base.snapshot.rows s.position]? = some item ∧
      Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
        (item.header :: item.credential :: item.parts) := by
  apply included.imp_left
  rintro ⟨ri, gi, out, reported, e, k, c, row, n, name, slot, pos, tracker, counted,
    same, atRow, cell, claimed, total⟩
  refine ⟨ri, gi, out, reported, e, k, c, row, n, name, slot, pos, tracker, counted,
    same, atRow, cell, claimed, ?_⟩
  exact Tally.MarkedColumn.bits e.signed total (e.column claimed).1 atRow
    (by rw [cell]; rfl) (by split <;> decide)

/-- Apply to the surviving contribution in Position.reviewed_amended_option.
    The assigned column and the bit refer to the same reviewed option ID. -/
theorem AmendedTally.View.NamedColumn.bit_total
    {f : AmendedTally.View .test pin code} {ri : Nat} {out : Tally.Result}
    (included : f.NamedColumn ri out s part j id (if id ∈ r.selected.val then 1 else 0)) :
    let timeline := f.closed.audit.timeline
    ∃ gi reported, ∃ e : AmendedTally.GroupEvidence f.tally ri gi out reported,
      ∃ k : Nat, ∃ c : Contribution, ∃ n : Nat,
        (e.verified.grouped.collected.inputs.filter
          (fun a => reported.1.cells.contains a.cell))[k]? = some c ∧
        c.ballot.position = s.position ∧ c.ballot.tracker = s.tracker.val ∧
        c.part = part ∧ e.verified.grouped.contest.canonical[j]? = some id ∧
        reported.2[j]? = some n ∧
        Tally.BitColumn timeline.ceremony.keys.joint
          timeline.start.checked.election.authorities.threshold.toNat
          reported.1.ballots e.matrix e.shares k j n (if id ∈ r.selected.val then 1 else 0) := by
  obtain ⟨gi, reported, e, k, c, n, slot, pos, tracker, same, name, claimed, total⟩ := included
  refine ⟨gi, reported, e, k, c, n, slot, pos, tracker, same, name, claimed, ?_⟩
  obtain ⟨_, _, matrix, decoded, height, _⟩ := SumAggregate.aggregate_ok e.product
  rw [Except.ok.inj (decoded.symm.trans e.decoded)] at height
  have index : k < e.matrix.length := by
    rw [height, parts, List.length_map]
    exact (List.getElem?_eq_some_iff.mp slot).choose
  have allCells := List.filterMap_length_eq_length.mp
    ((e.column claimed).1.trans (height.trans e.size).symm)
  exact Tally.MarkedColumn.bits e.signed total (e.column claimed).1
    (List.getElem?_eq_getElem index) (allCells _ (List.getElem_mem index))
    (by split <;> decide)

end SafeVote.Format2
