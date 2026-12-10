import SafeVote.Log.Times

/-! # Witness time windows for a completed tally

Apply this policy to each final checkpoint separately after verification.
The caller supplies a trusted clock and tolerances in whole POSIX seconds.
Only authenticated witness lines count. The intake need not renew its own
line. A recent quorum cannot establish source independence or exclude a
newer, withheld tree. -/
namespace SafeVote.Log.Recency
open Profile (Bytes)

structure Window where
  now : Nat
  maxAge : Nat
  futureSkew : Nat
  safe : now ≤ maxNumber ∧ maxAge ≤ maxNumber ∧ futureSkew ≤ maxNumber

def window (now maxAge futureSkew : Nat) : Except String Window :=
  if safe : now ≤ maxNumber ∧ maxAge ≤ maxNumber ∧ futureSkew ≤ maxNumber then
    .ok ⟨now, maxAge, futureSkew, safe⟩
  else .error "invalid-arguments"

/-- Nat subtraction saturates at the POSIX epoch. Addition is exact and
    the upper cutoff need never exceed the largest admissible stamp. -/
def Window.lower (p : Window) := p.now - p.maxAge
def Window.upper (p : Window) := min maxNumber (p.now + p.futureSkew)

theorem Window.ordered (p : Window) : p.lower ≤ p.upper := by
  have := p.safe.1
  unfold lower upper
  omega

structure Assessment where
  threshold : Nat
  inWindow : List Nat
  stale : List Nat
  future : List Nat

def Assessment.quorum (result : Assessment) : Bool :=
  decide (result.threshold ≤ result.inWindow.length)

private def classify (p : Window) (threshold : Nat) (ws : List WitnessTime) : Assessment :=
  { threshold
    inWindow := (ws.filter fun w => p.lower ≤ w.signedAt && w.signedAt ≤ p.upper).map WitnessTime.index
    stale := (ws.filter fun w => w.signedAt < p.lower).map WitnessTime.index
    future := (ws.filter fun w => p.upper < w.signedAt).map WitnessTime.index }

variable {t : CheckpointTrust} {note : Bytes} {v : Verified}

/-- Keep the check tied to the same pinned trust, note and verified
    checkpoint as the supplied times. The signature proof is erased. -/
def assess (p : Window) (_signed : t.verify note = .ok v) (times : SignedTimes t note v) :
    Assessment :=
  classify p t.threshold times.witnesses

private theorem perm (p : Window) (k : Nat) (ws : List WitnessTime) :
    let a := classify p k ws
    (a.inWindow ++ a.stale ++ a.future).Perm (ws.map WitnessTime.index) := by
  dsimp only [classify]
  induction ws with
  | nil => exact .refl _
  | cons w ws ih =>
    have := p.ordered
    by_cases old : w.signedAt < p.lower
    · have early : ¬ p.upper < w.signedAt := by omega
      simp only [List.filter_cons, decide_eq_true old, decide_eq_false early,
        decide_eq_false (show ¬ p.lower ≤ w.signedAt by omega), Bool.false_and,
        Bool.false_eq_true, ite_false, ite_true, List.map_cons, List.append_assoc, List.cons_append]
      rw [List.append_assoc] at ih
      exact List.perm_middle.trans (ih.cons _)
    by_cases late : p.upper < w.signedAt
    · simp only [List.filter_cons, decide_eq_false old, decide_eq_true late,
        decide_eq_false (show ¬ w.signedAt ≤ p.upper by omega), Bool.and_false,
        Bool.false_eq_true, ite_false, ite_true, List.map_cons]
      exact List.perm_middle.trans (ih.cons _)
    · simp only [List.filter_cons, decide_eq_false old, decide_eq_false late,
        decide_eq_true (show p.lower ≤ w.signedAt by omega),
        decide_eq_true (show w.signedAt ≤ p.upper by omega),
        Bool.true_and, Bool.false_eq_true, ite_false, ite_true, List.map_cons, List.cons_append]
      exact ih.cons _

variable (p : Window) (signed : t.verify note = .ok v) (times : SignedTimes t note v)

/-- Together the three reports contain every counted index exactly once.
    This also rules out one witness contributing to two different buckets. -/
theorem partition :
    let a := assess p signed times
    (a.inWindow ++ a.stale ++ a.future).Perm v.cosigners ∧
    (a.inWindow ++ a.stale ++ a.future).Nodup := by
  have h := perm p t.threshold times.witnesses
  rw [times.indices] at h
  exact ⟨h, h.symm.nodup (quorum_met (verify_of_trust signed).2).2.1⟩

theorem inWindow_iff (i : Nat) :
    i ∈ (assess p signed times).inWindow ↔
      ∃ w ∈ times.witnesses, w.index = i ∧ p.lower ≤ w.signedAt ∧ w.signedAt ≤ p.upper := by
  simp only [assess, classify, List.mem_map, List.mem_filter, Bool.and_eq_true, decide_eq_true_eq]
  simp only [and_left_comm, and_comm]

theorem stale_iff (i : Nat) :
    i ∈ (assess p signed times).stale ↔
      ∃ w ∈ times.witnesses, w.index = i ∧ w.signedAt < p.lower := by
  simp only [assess, classify, List.mem_map, List.mem_filter, decide_eq_true_eq]
  simp only [and_left_comm, and_comm]

theorem future_iff (i : Nat) :
    i ∈ (assess p signed times).future ↔
      ∃ w ∈ times.witnesses, w.index = i ∧ p.upper < w.signedAt := by
  simp only [assess, classify, List.mem_map, List.mem_filter, decide_eq_true_eq]
  simp only [and_left_comm, and_comm]

/-- The boolean accepts exactly when there is a set of at least the pinned
    threshold of distinct witnesses with authenticated times in the window.
    State the upper endpoint without saturation, including at maxNumber. -/
theorem quorum_iff :
    (assess p signed times).quorum = true ↔
      ∃ indices : List Nat, indices.Nodup ∧ t.threshold ≤ indices.length ∧
        ∀ i ∈ indices, ∃ w ∈ times.witnesses, w.index = i ∧
          p.now - p.maxAge ≤ w.signedAt ∧ w.signedAt ≤ p.now + p.futureSkew := by
  rw [Assessment.quorum, decide_eq_true_eq]
  constructor
  · intro ok
    have nd := (partition p signed times).2
    refine ⟨_, (List.nodup_append.mp (List.nodup_append.mp nd).1).1, ok, ?_⟩
    intro i hi
    obtain ⟨w, mem, eq, lo, upper⟩ := (inWindow_iff p signed times i).mp hi
    exact ⟨w, mem, eq, lo, Nat.le_trans upper (Nat.min_le_right _ _)⟩
  · rintro ⟨indices, nd, enough, good⟩
    apply Nat.le_trans enough
    apply List.Nodup.length_le_of_subset nd
    intro i hi
    obtain ⟨w, mem, eq, lo, upper⟩ := good i hi
    obtain ⟨_, _, _, _, hs⟩ := times.authenticated
    obtain ⟨_, _, auth⟩ := hs w mem
    exact (inWindow_iff p signed times i).mpr ⟨w, mem, eq, lo, Nat.le_min.mpr ⟨auth.1, upper⟩⟩

end SafeVote.Log.Recency
