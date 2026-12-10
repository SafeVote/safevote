import Std

/-! # Admission time for an unamended poll

The authenticated definition supplies one interval in absolute Unix seconds.
On a fresh attempt the caller must persist the returned high-water mark under
the same lock, even on refusal. Exact pending and committed retries bypass
this check, keeping the original reservation and the existing high-water mark.
The policy neither samples the clock nor establishes its accuracy. -/

namespace SafeVote.Format2.AdmissionWindow

structure Window where
  opens : UInt64
  closes : UInt64
  ordered : opens < closes

structure Decision where
  high : UInt64
  allowed : Bool
  deriving Repr, DecidableEq

/-- Run both at dispatch and again when claiming a new slot. The head must
    still be current and the slot vacant at the second check. -/
def reserve (w : Window) (high now : UInt64) (current vacant frozen : Bool) : Decision :=
  ⟨max high now, current && vacant && !frozen &&
    decide (w.opens ≤ now ∧ now < w.closes ∧ high ≤ now)⟩

/-- A first freeze needs a current clock reading at or beyond closing and
    no outstanding reservation. A historical high alone does not suffice. -/
def freeze (w : Window) (high now : UInt64) (pending frozen : Bool) : Decision :=
  ⟨max high now, !pending && !frozen && decide (w.closes ≤ now)⟩

variable {w : Window} {high now later : UInt64} {current vacant frozen pending : Bool}

theorem reserve_iff :
    (reserve w high now current vacant frozen).allowed = true ↔
      current = true ∧ vacant = true ∧ frozen = false ∧
      w.opens ≤ now ∧ now < w.closes ∧ high ≤ now := by
  simp [reserve, and_assoc]

theorem freeze_iff :
    (freeze w high now pending frozen).allowed = true ↔
      pending = false ∧ frozen = false ∧ w.closes ≤ now := by
  simp [freeze, and_assoc]

/-- A refusal records the same observation as a successful decision. -/
theorem reserve_high :
    (reserve w high now current vacant frozen).high = max high now := rfl

theorem freeze_high :
    (freeze w high now pending frozen).high = max high now := rfl

private theorem retained {t : UInt64} (seen : t ≤ high ∨ t ≤ now) : t ≤ max high now := by
  rw [UInt64.max_def]
  split
  · rename_i forward
    exact seen.elim (fun h => UInt64.le_trans h forward) id
  · rename_i rollback
    exact seen.elim id (fun h => UInt64.le_trans h (UInt64.le_of_lt (UInt64.not_le.mp rollback)))

theorem high_monotone :
    high ≤ (reserve w high now current vacant frozen).high ∧
    high ≤ (freeze w high now pending frozen).high := by
  have h : high ≤ max high now := retained (.inl (UInt64.le_refl high))
  exact ⟨h, h⟩

/-- Either kind of observation latches the deadline. This includes a stale
    proposal, a busy slot and a freeze refused while a signer is pending. -/
theorem cutoff_durable (seen : w.closes ≤ high ∨ w.closes ≤ now) :
    w.closes ≤ (reserve w high now current vacant frozen).high ∧
    w.closes ≤ (freeze w high now pending frozen).high := by
  exact ⟨retained seen, retained seen⟩

/-- A new position remains impossible at every later reading, including
    one that rolls the clock back inside the voting interval. -/
theorem cutoff_irreversible (closed : w.closes ≤ high) :
    (reserve w high later current vacant frozen).allowed = false := by
  rw [Bool.eq_false_iff]
  intro allowed
  obtain ⟨_, _, _, _, before, ordered⟩ := reserve_iff.mp allowed
  exact UInt64.not_lt.mpr (UInt64.le_trans closed ordered) before

end SafeVote.Format2.AdmissionWindow
