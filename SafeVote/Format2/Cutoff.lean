import SafeVote.Format2.Audit

/-! # Exact credential replacement cutoff (§8.3)

The cutoff only accounts for credential changes. Eligibility decisions,
the voting deadline and the final choice between ballots are separate. -/

namespace SafeVote.Format2

namespace Roll

variable {ctx : Context} {handle : Digest} {s last : Current} {changes : List Change}

/-- The previous cutoff is strictly below the next possible amendment
    position. This invariant lets a later void subsume all earlier voids. -/
private theorem Chain.cutoff_from (t : Chain ctx handle s changes last)
    (prior : ∀ i ∈ s.voidBefore, i.toNat < s.next) (position : Nat) :
    (∀ i ∈ last.voidBefore, i.toNat ≤ position) ↔
      (∀ i ∈ s.voidBefore, i.toNat ≤ position) ∧
      ∀ ch ∈ changes, ch.effect = .voidEarlier → ch.position.toNat ≤ position := by
  induction t with
  | done => simp
  | @step s ch cs final valid _ ih =>
    have below : ∀ i ∈ s.voidBefore, i.toNat ≤ ch.position.toNat :=
      fun i hi => Nat.le_trans (Nat.le_of_lt (prior i hi)) valid.ordered.1
    cases effect : ch.effect with
    | keepEarlier =>
      have next : ∀ i ∈ (s.advance ch).voidBefore, i.toNat < (s.advance ch).next := by
        simp only [Current.advance, effect]
        exact fun i hi => Nat.lt_succ_of_le (below i hi)
      rw [ih next]
      simp [Current.advance, effect]
    | voidEarlier =>
      have next : ∀ i ∈ (s.advance ch).voidBefore, i.toNat < (s.advance ch).next := by
        simp [Current.advance, effect]
      rw [ih next]
      simp only [Current.advance, effect, Option.mem_def, Option.some.injEq,
        List.forall_mem_cons, forall_eq', true_implies]
      exact ⟨fun ok => ⟨fun i hi => Nat.le_trans (below i hi) ok.1, ok⟩, And.right⟩

/-- Starting at the locked credential, a position survives precisely when
    no void-earlier change in this chain lies strictly after it. -/
theorem Chain.cutoff {leaf : Leaf}
    (t : Chain ctx leaf.handle (initial leaf) changes last) (position : Nat) :
    (∀ i ∈ last.voidBefore, i.toNat ≤ position) ↔
      ∀ ch ∈ changes, ch.effect = .voidEarlier → ch.position.toNat ≤ position := by
  simpa [initial] using t.cutoff_from (by simp [initial]) position

end Roll

namespace Audit

variable {c : LockedLog.Config} {styles : List Definition.Style} {x : Input}
  {changes : List Roll.Change}

/-- Read the cutoff from the final table, quantifying over the complete
    interleaved change list. Other handles cannot affect this result. -/
theorem Scanned.cutoff (s : Scanned c styles x changes) (r : Registration c styles)
    (member : r ∈ s.initialIndex.roster) (position : Nat) :
    ∃ account, s.final[r.leaf.handle.val]? = some account ∧
      ((∀ i ∈ account.current.voidBefore, i.toNat ≤ position) ↔
        ∀ ch ∈ changes, ch.handle = r.leaf.handle → ch.effect = .voidEarlier →
          ch.position.toNat ≤ position) := by
  have start := (s.initialIndex.lookup _ _).mpr ⟨r, member, rfl, rfl⟩
  obtain ⟨last, state, _, found, chain, _, _⟩ := s.steps.account r
    (s := Roll.initial r.leaf) (a := Admission.initial) start
  refine ⟨_, found, ?_⟩
  simpa [selected, List.mem_filter, and_imp, Subtype.ext_iff] using chain.cutoff position

/-- A lookup alone suffices. The scan preserves the registration under
    every key, so this covers all and only accounts found in the final table. -/
theorem Scanned.lookup_cutoff (s : Scanned c styles x changes) {tag : Profile.Bytes}
    {account : Account c styles} (found : s.final[tag]? = some account) (position : Nat) :
    (∀ i ∈ account.current.voidBefore, i.toNat ≤ position) ↔
      ∀ ch ∈ changes, ch.handle.val = tag → ch.effect = .voidEarlier →
        ch.position.toNat ≤ position := by
  have eq := s.steps.registration_eq tag
  rw [found, Option.map_some] at eq
  obtain ⟨start, initial, _⟩ := Option.map_eq_some_iff.mp eq.symm
  obtain ⟨r, member, rfl, _⟩ := (s.initialIndex.lookup _ _).mp initial
  obtain ⟨a, same, iff⟩ := s.cutoff r member position
  rw [found] at same
  cases same
  simpa only [Subtype.ext_iff] using iff

open Profile

/-- Both builders prove uniqueness while inserting each registration. -/
theorem AccountIndex.build_nodup {pairs : List (Bytes × Bytes)}
    {idx : AccountIndex c styles pairs}
    (_built : AccountIndex.build c styles pairs = .ok idx) :
    (idx.roster.map fun r => r.leaf.handle.val).Nodup := idx.nodup

theorem Scanned.roster_nodup {s : Scanned c styles x changes} {workload}
    (_success : scanAccounts c styles x changes workload = .ok s) :
    (s.initialIndex.roster.map fun r => r.leaf.handle.val).Nodup := s.initialIndex.nodup

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin expected : Digest} {raw : Bytes}

/-- Every accepted audit has a roster with no repeated handle bytes. -/
theorem Checked.roster_nodup {d : Definition.Checked caps mode pin raw}
    {scope : Bool} {v : Checked d expected x scope} {workload}
    (_success : admissions d expected x scope workload = .ok v) :
    (v.initialIndex.roster.map fun r => r.leaf.handle.val).Nodup := v.initialIndex.nodup

end Audit
end SafeVote.Format2
