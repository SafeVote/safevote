import SafeVote.Profile.Board
import SafeVote.Profile.SharedIndices

/-! # What a witness quorum establishes

`quorum` is a boolean check. These statements say what its acceptance implies
and how two accepted quorums over four witnesses must overlap. They do not say
that a signature cannot be forged. -/

namespace SafeVote.Profile

/-- `quorum` accepts exactly three or four signatures from distinct witness
    positions, each valid under the key at its position on this exact message. -/
theorem quorum_iff {keys : List Bytes} {message : Bytes} {sigs : List Signature} :
    quorum keys message sigs = true ↔
      3 ≤ sigs.length ∧ sigs.length ≤ 4 ∧ (sigs.map Signature.signer).Nodup ∧
      ∀ s ∈ sigs, ∃ key, keys[s.signer]? = some key ∧
        signatureOK key message s.bytes = true := by
  simp only [quorum, Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true, Option.any_eq_true,
    and_assoc]

/-- An accepted quorum has at least three distinct signer positions. Each is
    below the number of witness keys, and the key there signed this message. -/
theorem quorum_ok {keys : List Bytes} {message : Bytes} {sigs : List Signature}
    (h : quorum keys message sigs = true) :
    3 ≤ (sigs.map Signature.signer).length ∧ (sigs.map Signature.signer).Nodup ∧
      ∀ s ∈ sigs, s.signer < keys.length ∧ ∃ key, keys[s.signer]? = some key ∧
        signatureOK key message s.bytes = true := by
  obtain ⟨h3, _, hnodup, hvalid⟩ := quorum_iff.mp h
  refine ⟨by simpa using h3, hnodup, fun s hs => ?_⟩
  obtain ⟨key, hkey, hsig⟩ := hvalid s hs
  exact ⟨(List.getElem?_eq_some_iff.mp hkey).1, key, hkey, hsig⟩

/-- Any two sets of at least three distinct indices drawn from four share at
    least two indices. -/
theorem quorum_overlap {xs ys : List Nat} (hx : xs.Nodup) (hy : ys.Nodup)
    (hx3 : 3 ≤ xs.length) (hy3 : 3 ≤ ys.length) (hxb : ∀ i ∈ xs, i < 4)
    (hyb : ∀ i ∈ ys, i < 4) : 2 ≤ (xs.filter ys.contains).length := by
  have := shared_indices hx hy hxb hyb
  omega

private theorem signed_of_mem {keys : List Bytes} {message : Bytes} {sigs : List Signature}
    (h : quorum keys message sigs = true) {k : Nat} (hk : k ∈ sigs.map Signature.signer) :
    ∃ key sig, keys[k]? = some key ∧ signatureOK key message sig = true := by
  obtain ⟨s, hs, rfl⟩ := List.mem_map.mp hk
  obtain ⟨_, key, hkey, hsig⟩ := (quorum_ok h).2.2 s hs
  exact ⟨key, s.bytes, hkey, hsig⟩

/-- Two accepted quorums over the same four witness keys share two witness
    positions: two keys each carry a valid signature on both messages. -/
theorem quorum_intersect {keys : List Bytes} {m₁ m₂ : Bytes} {s₁ s₂ : List Signature}
    (hkeys : keys.length = 4) (h₁ : quorum keys m₁ s₁ = true) (h₂ : quorum keys m₂ s₂ = true) :
    ∃ i j : Nat, i ≠ j ∧ ∀ k : Nat, k = i ∨ k = j → ∃ key sig₁ sig₂, keys[k]? = some key ∧
      signatureOK key m₁ sig₁ = true ∧ signatureOK key m₂ sig₂ = true := by
  obtain ⟨hx3, hx, hxv⟩ := quorum_ok h₁
  obtain ⟨hy3, hy, hyv⟩ := quorum_ok h₂
  have hbound : ∀ {sigs : List Signature}, (∀ s ∈ sigs, s.signer < keys.length) →
      ∀ i ∈ sigs.map Signature.signer, i < 4 := by
    intro sigs hv i hi
    obtain ⟨s, hs, rfl⟩ := List.mem_map.mp hi
    exact hkeys ▸ hv s hs
  have hshared := quorum_overlap hx hy hx3 hy3 (hbound fun s hs => (hxv s hs).1)
    (hbound fun s hs => (hyv s hs).1)
  have hnodup : ((s₁.map Signature.signer).filter (s₂.map Signature.signer).contains).Nodup :=
    List.Pairwise.filter _ hx
  have hboth : ∀ k ∈ (s₁.map Signature.signer).filter (s₂.map Signature.signer).contains,
      ∃ key sig₁ sig₂, keys[k]? = some key ∧ signatureOK key m₁ sig₁ = true ∧
        signatureOK key m₂ sig₂ = true := by
    intro k hk
    obtain ⟨hk₁, hk₂⟩ := List.mem_filter.mp hk
    obtain ⟨key, sig₁, hkey, hsig₁⟩ := signed_of_mem h₁ hk₁
    obtain ⟨key', sig₂, hkey', hsig₂⟩ := signed_of_mem h₂ (List.contains_iff_mem.mp hk₂)
    cases hkey.symm.trans hkey'
    exact ⟨key, sig₁, sig₂, hkey, hsig₁, hsig₂⟩
  match hc : (s₁.map Signature.signer).filter (s₂.map Signature.signer).contains,
      hshared, hnodup, hboth with
  | i :: j :: _, _, hnodup, hboth =>
    refine ⟨i, j, ?_, ?_⟩
    · exact (List.pairwise_cons.mp hnodup).1 j (List.mem_cons_self ..)
    · rintro k (rfl | rfl)
      · exact hboth k (List.mem_cons_self ..)
      · exact hboth k (List.mem_cons_of_mem _ (List.mem_cons_self ..))

end SafeVote.Profile
