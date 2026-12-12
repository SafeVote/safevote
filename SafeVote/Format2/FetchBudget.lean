import SafeVote.Profile.Crypto
import Lean.Data.Json

/-! Admission of one independent tracker fetch (§11.2). The caller supplies
    the receipt time and signed policy, serializes requests for a tracker, and
    persists both returned fields before releasing evidence. -/
namespace SafeVote.Format2.FetchBudget
open Profile
open Lean (Json toJson)

structure Policy where
  received : Nat
  window : Nat
  fetches : Nat

structure State where
  high : Nat
  used : Nat
  deriving DecidableEq, Repr

def initial (p : Policy) : State := ⟨p.received, 0⟩

inductive Status where
  | served | expired | exhausted | rollback
  deriving DecidableEq, Repr

private def Status.label : Status → String
  | .served => "served"
  | .expired => "expired"
  | .exhausted => "exhausted"
  | .rollback => "rollback"

structure Decision where
  status : Status
  state : State
  deriving DecidableEq, Repr

/-- The deadline is exclusive. Nat addition keeps it exact even when it
    exceeds the largest input timestamp. -/
def evaluate (p : Policy) (s : State) (now : Nat) : Decision :=
  let status := if now < s.high then .rollback
    else if p.received + p.window ≤ now then .expired
    else if p.fetches ≤ s.used then .exhausted
    else Status.served
  ⟨status, max s.high now, s.used + (if status = .served then 1 else 0)⟩

theorem served_iff (p : Policy) (s : State) (now : Nat) :
    (evaluate p s now).status = .served ↔
      s.high ≤ now ∧ now < p.received + p.window ∧ s.used < p.fetches := by
  unfold evaluate
  split <;> rename_i h
  · simp; omega
  · split <;> rename_i h'
    · simp; omega
    · split <;> simp_all <;> omega

theorem high_monotone (p : Policy) (s : State) (now : Nat) :
    s.high ≤ (evaluate p s now).state.high ∧ now ≤ (evaluate p s now).state.high :=
  ⟨Nat.le_max_left _ _, Nat.le_max_right _ _⟩

theorem used_step (p : Policy) (s : State) (now : Nat) :
    (evaluate p s now).state.used =
      s.used + (if (evaluate p s now).status = .served then 1 else 0) := rfl

theorem used_monotone (p : Policy) (s : State) (now : Nat) :
    s.used ≤ (evaluate p s now).state.used := by rw [used_step]; omega

theorem respects_limit (p : Policy) (s : State) (now : Nat) (valid : s.used ≤ p.fetches) :
    (evaluate p s now).state.used ≤ p.fetches := by
  rw [used_step]
  split
  · rename_i served
    have room := ((served_iff p s now).mp served).2.2
    omega
  · omega

/-- Once the deadline has been seen or the budget consumed, evaluating
    another request preserves that condition and cannot serve it. -/
theorem no_resurrection (p : Policy) (s : State) (now : Nat)
    (terminal : p.received + p.window ≤ s.high ∨ p.fetches ≤ s.used) :
    (evaluate p s now).status ≠ .served ∧
      (p.received + p.window ≤ (evaluate p s now).state.high ∨
       p.fetches ≤ (evaluate p s now).state.used) := by
  constructor
  · intro served
    have := (served_iff p s now).mp served
    omega
  · have := (high_monotone p s now).1
    have := used_monotone p s now
    omega

def inputBytes := 48

/-- Six u64be words: received, window, fetches, high, used, now.
    All three timestamps must fit exactly in JavaScript numbers. -/
def check (input : Bytes) : Check String := do
  require (input.size == inputBytes) "invalid-wire"
  let field := fun offset => num (input.extract offset (offset + 8))
  let p : Policy := ⟨field 0, field 8, field 16⟩
  let s : State := ⟨field 24, field 32⟩
  let now := field 40
  let maxSeconds := 9007199254740991
  require (p.received ≤ s.high && s.high ≤ maxSeconds && now ≤ maxSeconds &&
    1 ≤ p.window && p.window ≤ 86400 && 1 ≤ p.fetches && p.fetches ≤ 64 &&
    s.used ≤ p.fetches) "invalid-wire"
  let d := evaluate p s now
  return (Json.mkObj [("status", toJson d.status.label), ("high", toJson d.state.high),
    ("used", toJson d.state.used)]).compress

end SafeVote.Format2.FetchBudget
