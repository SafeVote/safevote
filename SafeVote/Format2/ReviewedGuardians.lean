import SafeVote.Format2.ReviewedBits

/-! # Use the guardian keys from the signed ceremony for a reviewed total

The coefficient commitments, their membership and the threshold bound come
from replay. Honesty of the individual decryption factors remains separate. -/
namespace SafeVote.Format2
open Profile

namespace CeremonyKeys

private theorem combine_members {cs : List Nat} {row : List Bytes}
    (members : ∀ x ∈ cs, member x = true)
    (valid : ∀ b ∈ row, member (num b) = true) :
    ∀ x ∈ combine cs row, member x = true := by
  intro x hx
  rw [combine, ← List.map_uncurry_zip_eq_zipWith] at hx
  obtain ⟨⟨l, r⟩, slot, rfl⟩ := List.mem_map.mp hx
  obtain ⟨left, right⟩ := List.of_mem_zip slot
  exact member_mul (members l left) (valid r right)

/-- Keep the constant coefficient and the remaining commitments in the
    same induction. Each accepted row has exactly the accumulator width. -/
private theorem fold_coefficients {rows : Matrix} {z : Nat} {cs : List Nat}
    (width : ∀ row ∈ rows, row.length = cs.length + 1)
    (valid : ∀ row ∈ rows, ∀ b ∈ row, member (num b) = true)
    (members : ∀ x ∈ z :: cs, member x = true) :
    let key := rows.foldl (fun acc row => mul acc (num (row.headD .empty))) z
    ∃ rest, rows.foldl combine (z :: cs) = key :: rest ∧ rest.length = cs.length ∧
      ∀ x ∈ key :: rest, member x = true := by
  induction rows generalizing z cs with
  | nil => exact ⟨cs, rfl, rfl, members⟩
  | cons row rows ih =>
    obtain ⟨size, sizes⟩ := List.forall_mem_cons.mp width
    obtain ⟨head, tail⟩ := List.forall_mem_cons.mp valid
    cases row with
    | nil => simp at size
    | cons b row =>
      have len : (combine cs row).length = cs.length := by
        simp [combine, Nat.succ.inj size]
      obtain ⟨rest, eq, count, group⟩ := ih (z := mul z (num b)) (cs := combine cs row)
        (by rw [len]; exact sizes) tail (combine_members members head)
      exact ⟨rest, eq, count.trans len, group⟩

/-- The share at each one-based guardian index is the evaluation of the
    same threshold-sized vector of group elements, headed by the joint key. -/
def ShareKeys (keys : ElectionContext.Keys) (threshold : Nat) : Prop :=
  ∃ rest : List Nat, rest.length + 1 = threshold ∧ (∀ x ∈ rest, member x = true) ∧
    ∀ i, 1 ≤ i → i ≤ keys.count.toNat →
      keys.shares[i - 1]? = some (int4096.shareKey (keys.joint :: rest) i)

theorem Derived.share_keys {n k cap : UInt64} {matrix : Matrix} (d : Derived n k cap matrix) :
    ShareKeys d.keys k.toNat := by
  have lower : 2 ≤ k.toNat := UInt64.le_iff_toNat_le.mp d.threshold.1
  have len : (List.replicate (k.toNat - 1) (1 : Nat)).length + 1 = k.toNat := by
    rw [List.length_replicate]; omega
  obtain ⟨rest, eq, count, members⟩ := fold_coefficients (rows := matrix)
    (z := 1) (cs := List.replicate (k.toNat - 1) 1)
    (by rw [len]; exact d.width) (fun row h b hb => (d.valid row h b hb).2)
    (by rw [← List.replicate_succ]; intro x hx; rw [(List.mem_replicate.mp hx).2]; exact member_one)
  have jointEq : d.keys.joint = joint matrix := by
    rw [ElectionContext.Keys.joint, d.jointKey]
    exact num_fixed (Nat.lt_trans (member_iff.mp (members _ List.mem_cons_self)).2.1 p_fits)
  have coeff : coefficients k.toNat matrix = joint matrix :: rest := by
    unfold coefficients
    rw [show List.replicate k.toNat 1 = 1 :: List.replicate (k.toNat - 1) (1 : Nat) by
      rw [← List.replicate_succ, Nat.sub_add_cancel (by omega)]]
    exact eq
  refine ⟨rest, by rw [count, len], fun x hx => members x (List.mem_cons_of_mem _ hx), ?_⟩
  intro i lo hi
  rw [d.count] at hi
  rw [ElectionContext.Keys.shares, d.shareKeys, List.getElem?_map]
  change Option.map num (((List.range' 1 n.toNat).map
    (fun j => point (evaluate (coefficients k.toNat matrix) j)))[i - 1]?) = _
  rw [List.getElem?_map, List.getElem?_range' (by omega), Nat.one_mul,
    show 1 + (i - 1) = i by omega, Option.map_some, Option.map_some, evaluate_eq, coeff, jointEq]
  exact congrArg some (num_fixed (Nat.lt_trans
    (member_iff.mp (int4096_laws.member_shareKey members i)).2.1 p_fits))

end CeremonyKeys

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest} {raw : Bytes}
  {d : Definition.Checked caps mode pin raw} {budget : Ceremony.Budget}

private theorem Ceremony.exchange_keys {rows : Ceremony.Rows} {exchange : Ceremony.Exchange}
    {valid : Authorities.validate d.election.authorities = .ok ()}
    (ok : Ceremony.checkExchange d budget valid rows = .ok exchange) :
    CeremonyKeys.ShareKeys exchange.keys d.election.authorities.threshold.toNat := by
  unfold Ceremony.checkExchange at ok
  iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨derived, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, _, done⟩ := Profile.Checked.bind_ok.mp ok
  cases done
  exact derived.share_keys

/-- The key relationship follows from the actual public replay. No extra
    commitment matrix or separate key-agreement premise is supplied. -/
theorem Ceremony.replayed_keys {rows : List RollPrefix.Row} {bodies : List Bytes}
    {r : Ceremony.Result} (ok : Ceremony.replay d budget rows bodies = .ok r) :
    CeremonyKeys.ShareKeys r.keys d.election.authorities.threshold.toNat := by
  unfold Ceremony.replay at ok
  iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · cases ok
  split at ok
  obtain ⟨exchange, checked, ok⟩ := Profile.Checked.bind_ok.mp ok
  iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  rw [← Profile.Checked.pure_ok.mp ok]
  exact Ceremony.exchange_keys checked

namespace Tally

/-- A reviewed bit total stated only in terms of the actual share keys.
    The remaining guardian premise is the truth of the equal-log statement
    for each participating guardian, not possession of a second transcript. -/
def GuardianColumn (keys : ElectionContext.Keys) (ballots : Nat) (matrix : List (List Cipher))
    (shares : List SumShares.Share) (i j n bit : Nat) : Prop :=
  ∀ (before after : List (Nat × Nat)),
    (matrix.take i).filterMap (·[j]?) = (before.map fun x => int4096.lifted keys.joint x.1 x.2) →
    (matrix.drop (i + 1)).filterMap (·[j]?) = (after.map fun x => int4096.lifted keys.joint x.1 x.2) →
    (∀ x ∈ before, x.2 < 2) → (∀ x ∈ after, x.2 < 2) →
    (∀ p ∈ (SumShares.indices shares).zip ((SumShares.factors shares).filterMap (·[j]?)),
      ∀ key, keys.shares[p.1 - 1]? = some key →
        int4096.SameLog g (int4096.product (matrix.filterMap (·[j]?))).a key p.2) →
    before.length + 1 + after.length = ballots ∧
      n = (before.map Prod.snd).sum + bit + (after.map Prod.snd).sum ∧ n ≤ ballots ∧ ballots < q

private theorem from_replay {params : Parameters} {shape : ContestShape}
    {gi i j n bit : Nat} {group : CountRow.Group} {columns : List Cipher}
    {matrix : List (List Cipher)}
    (opened : Opened params shape gi group columns)
    (certified : CeremonyKeys.ShareKeys params.keys params.threshold)
    (total : BitColumn params.keys.joint params.threshold group.group.ballots
      matrix group.shares i j n bit) :
    GuardianColumn params.keys group.group.ballots matrix group.shares i j n bit := by
  intro before after left right low high honest
  obtain ⟨rest, length, members, keyAt⟩ := certified
  apply total before after rest left right low high (by omega) members
  rintro ⟨index, factor⟩ slot
  obtain ⟨share, found, rfl⟩ := List.mem_map.mp (List.of_mem_zip slot).1
  have range := opened.guardians share found
  exact honest _ slot _ (keyAt _ range.1 range.2.1)

variable {base : Lifecycle.Input} {v : Lifecycle.Checked d code base} {x : TallyLog.Input}
  {t : Checked v x} {ri gi i j n bit : Nat} {out : Result} {reported : SumGroups.Group × List Nat}

/-- Use the ordinary tally's own signed ceremony and verified quorum. -/
theorem GroupEvidence.reviewed_bits (e : GroupEvidence t ri gi out reported)
    (total : BitColumn v.admitted.result.keys.joint d.election.authorities.threshold.toNat
      reported.1.ballots e.matrix e.shares i j n bit) :
    GuardianColumn v.admitted.result.keys reported.1.ballots e.matrix e.shares i j n bit :=
  from_replay (params := parameters v) (group := ⟨reported.1, reported.2, e.shares⟩) e.opened
    (Ceremony.replayed_keys v.admitted.replayed) total

end Tally

namespace AmendedTally
variable {base : AmendedCanvass.Input} {v : AmendedCanvass.Checked mode pin code base}
  {x : TallyLog.Input} {t : Checked v x} {ri gi i j n bit : Nat}
  {out : Tally.Result} {reported : SumGroups.Group × List Nat}

/-- Use the ceremony of the locked definition even if the current rules
    have changed since the ballot was signed. -/
theorem GroupEvidence.reviewed_bits (e : GroupEvidence t ri gi out reported)
    (total : Tally.BitColumn v.audit.timeline.ceremony.keys.joint
      v.audit.timeline.start.checked.election.authorities.threshold.toNat
      reported.1.ballots e.matrix e.shares i j n bit) :
    Tally.GuardianColumn v.audit.timeline.ceremony.keys
      reported.1.ballots e.matrix e.shares i j n bit :=
  Tally.from_replay (params := parameters v) (group := ⟨reported.1, reported.2, e.shares⟩) e.opened
    (Ceremony.replayed_keys (DefinitionTimeline.replay_facts v.audit.replayed).2.2.1) total

end AmendedTally
end SafeVote.Format2
