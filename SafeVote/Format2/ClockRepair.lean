import SafeVote.Format2.AdmissionWindow

/-! # Reviewed recovery of a scheduled recorder's clock

Clock projection of `recoverClock` for one fixed window from `fromChecked`.
Assume serialized operations, a surviving independent copy, and successful
checks of the reviewed history, custody and absence of pending or frozen
work. A refusal before independent retention rolls back the primary. A
failure after retention is an interrupted write. Neither path issues a slot.
This does not verify the host, storage, review evidence or clock accuracy. -/

namespace SafeVote.Format2.AdmissionWindow

structure ReviewedGap extends DurableClock where
  lag : primary < independent

inductive RepairStatus where
  | refused
  | replayed
  | retained (committed : Bool)

/-- A completed repair can be checked without sampling again. Otherwise the
    exact gap must still be present and the locked observation must reach the
    retained floor. Only the high from the reserve check is used. -/
def repair (w : Window) (r : ReviewedGap) (s : DurableClock) (now : UInt64)
    (committed : Bool) : RepairStatus × DurableClock :=
  if s.primary = s.independent ∧ r.independent ≤ s.primary then (.replayed, s)
  else if s.primary = r.primary ∧ s.independent = r.independent ∧
      s.independent ≤ (reserve w s.primary now true true false).high then
    (.retained committed, afterRetention s.primary now committed)
  else (.refused, s)

variable {w : Window} {r : ReviewedGap} {s t : DurableClock}
  {high now later : UInt64} {committed current vacant frozen : Bool}

theorem repair_replay (done : r.independent ≤ high) :
    repair w r ⟨high, high⟩ now committed = (.replayed, ⟨high, high⟩) := by
  simp [repair, done]

/-- On the original reviewed pair, a slow clock leaves both values intact. -/
theorem repair_exact :
    repair w r r.toDurableClock now committed =
      if r.independent ≤ now then (.retained committed, afterRetention r.primary now committed)
      else (.refused, r.toDurableClock) := by
  have lt := r.lag
  simp only [repair, reserve_high, UInt64.max_def, UInt64.ne_of_lt lt, false_and,
    ↓reduceIte, true_and]
  split
  · rfl
  · rename_i h
    have nn : ¬r.independent ≤ now := fun he => h (UInt64.le_trans (UInt64.le_of_lt lt) he)
    simp [nn, UInt64.not_le.mpr lt]

/-- A committed repair agrees at the sampled time. A retry only checks
    that agreement, even if a new sample would advance the clock again. -/
theorem repair_committed_retry (caught : r.independent ≤ now) :
    let saved := (repair w r r.toDurableClock now true).2
    saved.read? = some now ∧ repair w r saved later committed = (.replayed, saved) := by
  rw [repair_exact, ite_eq_left caught]
  have le := UInt64.le_trans (UInt64.le_of_lt r.lag) caught
  simp only [afterRetention, UInt64.max_def, le, ↓reduceIte]
  exact ⟨by simp [DurableClock.read?], repair_replay caught⟩

/-- A crash after advancing just the independent copy blocks both ordinary
    reads and another attempt under the old review, even at a later time. -/
theorem repair_interrupted_stale (advanced : r.independent < now) :
    let saved := (repair w r r.toDurableClock now false).2
    saved.read? = none ∧ repair w r saved later committed = (.refused, saved) := by
  have lt := UInt64.lt_trans r.lag advanced
  rw [repair_exact, ite_eq_left (UInt64.le_of_lt advanced)]
  simp [afterRetention, UInt64.max_def,
    UInt64.le_of_lt lt, mismatch_stops, UInt64.ne_of_lt lt, repair, (UInt64.ne_of_lt advanced).symm]

theorem repair_monotone :
    s.primary ≤ (repair w r s now committed).2.primary ∧
    s.independent ≤ (repair w r s now committed).2.independent := by
  unfold repair
  split
  · exact ⟨UInt64.le_refl _, UInt64.le_refl _⟩
  split
  · rename_i h
    refine ⟨?_, h.2.2⟩
    cases committed
    · exact UInt64.le_refl _
    · exact (high_monotone (w := w) (current := true) (vacant := true)
        (pending := false) (frozen := false) (high := s.primary) (now := now)).1
  · exact ⟨UInt64.le_refl _, UInt64.le_refl _⟩

/-- Both ordinary reserve and freeze observations use the same retained
    maximum. Only the primary may be restored from an arbitrary backup. -/
inductive ClockHistory (w : Window) (start : DurableClock) : DurableClock → Prop where
  | initial : ClockHistory w start start
  | observe {s : DurableClock} {prior : UInt64} (history : ClockHistory w start s)
      (read : s.read? = some prior) (now : UInt64) (committed : Bool) :
      ClockHistory w start (afterRetention prior now committed)
  | restore {s : DurableClock} (history : ClockHistory w start s) (backup : UInt64) :
      ClockHistory w start { s with primary := backup }
  | review {s : DurableClock} (history : ClockHistory w start s) (r : ReviewedGap) (now : UInt64)
      (committed : Bool) : ClockHistory w start (repair w r s now committed).2

private theorem agreed {prior : UInt64} (read : s.read? = some prior) :
    s.independent = prior := by
  simp [DurableClock.read?] at read
  exact read.1.symm.trans read.2

theorem ClockHistory.monotone (history : ClockHistory w s t) :
    s.independent ≤ t.independent := by
  induction history with
  | initial => exact UInt64.le_refl _
  | observe _ read now committed ih =>
    rw [agreed read] at ih
    exact UInt64.le_trans ih (high_monotone (w := w) (current := true) (vacant := true)
      (pending := false) (frozen := false) (now := now)).1
  | restore _ _ ih => exact ih
  | review _ _ _ _ ih => exact UInt64.le_trans ih repair_monotone.2

/-- A mismatched clock cannot supply the required read. Every matching read
    after a retained cutoff prohibits a fresh reservation, at any later time. -/
theorem ClockHistory.no_fresh_slot (history : ClockHistory w s t)
    (closed : w.closes ≤ s.independent) (read : t.read? = some high) :
    (reserve w high later current vacant frozen).allowed = false := by
  apply cutoff_irreversible
  rw [← agreed read]
  exact UInt64.le_trans closed history.monotone

/-- The repair itself can first observe the cutoff. After independent
    retention, even a crash before primary commit cannot reopen voting. -/
theorem ClockHistory.no_fresh_after_repair {prior : UInt64}
    (caught : r.independent ≤ now) (seen : w.closes ≤ now)
    (history : ClockHistory w (repair w r r.toDurableClock now committed).2 t)
    (read : t.read? = some prior) :
    (reserve w prior later current vacant frozen).allowed = false := by
  apply history.no_fresh_slot _ read
  rw [repair_exact, ite_eq_left caught]
  exact (cutoff_durable (w := w) (high := r.primary) (now := now) (current := true)
    (vacant := true) (pending := false) (frozen := false) (.inr seen)).1

end SafeVote.Format2.AdmissionWindow
