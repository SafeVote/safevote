import SafeVote.Format2.CeremonyPairs

/-! The sender and recipient indices used by share verification preserve the
    strict order of the ceremony schedule without wrapping on the wire. -/
namespace SafeVote.Format2.CeremonyPairs

/-- Senders increase between blocks. Within a block, removing the sender
    from the recipient list preserves the order of the remaining indices. -/
theorem ordered_pairs (n : Nat) :
    (pairs n).Pairwise (Prod.Lex (· < ·) (· < ·)) := by
  have ordered := List.pairwise_lt_range' (s := 1) (n := n) 1
  apply List.pairwise_flatMap.mpr
  constructor
  · intro i _
    apply List.pairwise_map.mpr
    exact (ordered.erase i).imp fun h => Prod.Lex.right i h
  · apply ordered.imp
    intro i j h x hx y hy
    obtain ⟨a, _, rfl⟩ := List.mem_map.mp hx
    obtain ⟨b, _, rfl⟩ := List.mem_map.mp hy
    exact Prod.Lex.left a b h

/-- Every guardian index fits in the unsigned field used in a share row. -/
theorem index_roundtrip {n i : Nat} (bound : n < 2 ^ 64) (hi : i ≤ n) :
    i.toUInt64.toNat = i := by
  rw [Nat.toUInt64_eq, UInt64.toNat_ofNat', Nat.mod_eq_of_lt (Nat.lt_of_le_of_lt hi bound)]

/-- Share rows remain strictly ordered after encoding the two indices. -/
theorem ordered_wire_pairs {n : Nat} (bound : n < 2 ^ 64) :
    ((pairs n).map fun p => (p.1.toUInt64, p.2.toUInt64)).Pairwise
      (Prod.Lex (· < ·) (· < ·)) := by
  apply List.pairwise_map.mpr
  apply (ordered_pairs n).imp_of_mem
  intro p q hp hq lt
  obtain ⟨_, pi, _, pj, _⟩ := mem_pairs.mp hp
  obtain ⟨_, qi, _, qj, _⟩ := mem_pairs.mp hq
  cases lt with
  | left _ _ h =>
    apply Prod.Lex.left
    rwa [UInt64.lt_iff_toNat_lt, index_roundtrip bound pi, index_roundtrip bound qi]
  | right _ h =>
    apply Prod.Lex.right
    rwa [UInt64.lt_iff_toNat_lt, index_roundtrip bound pj, index_roundtrip bound qj]

/-- Converting both guardian indices cannot identify two different pairs. -/
theorem pair_projection_injective {n : Nat} (bound : n < 2 ^ 64)
    {p q : Nat × Nat} (hp : p ∈ pairs n) (hq : q ∈ pairs n)
    (eq : (p.1.toUInt64, p.2.toUInt64) = (q.1.toUInt64, q.2.toUInt64)) : p = q := by
  obtain ⟨_, pi, _, pj, _⟩ := mem_pairs.mp hp
  obtain ⟨_, qi, _, qj, _⟩ := mem_pairs.mp hq
  have same := congrArg (fun t : UInt64 × UInt64 => (t.1.toNat, t.2.toNat)) eq
  simpa only [index_roundtrip bound pi, index_roundtrip bound pj,
    index_roundtrip bound qi, index_roundtrip bound qj] using same

/-- Equal wire indices identify one schedule position, even when there
    are more schedule positions than guardians. -/
theorem position_injective {n i j : Nat} (bound : n < 2 ^ 64)
    (hi : i < (pairs n).length) (hj : j < (pairs n).length)
    (eq : ((pairs n)[i].1.toUInt64, (pairs n)[i].2.toUInt64) =
          ((pairs n)[j].1.toUInt64, (pairs n)[j].2.toUInt64)) : i = j :=
  (nodup_pairs n).getElem_inj.mp
    (pair_projection_injective bound (List.getElem_mem hi) (List.getElem_mem hj) eq)

end SafeVote.Format2.CeremonyPairs
