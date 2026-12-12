import Std

/-! Phase of a fresh submission. The caller authenticates the election, the
    positions of its lock and voting close, and the current witnessed prefix
    of that same ordered log. Passing none requires that the authoritative
    prefix contains no voting close. A prefix of size n contains exactly the
    zero-based positions below n. A pass permits the clock and admission
    checks to continue. It does not reserve a position or admit the ballot. -/
namespace SafeVote.Format2.IntakePhase

def check (lockIndex : Nat) (votingCloseIndex : Option Nat) (prefixSize : Nat) :
    Except String Unit :=
  match votingCloseIndex with
  | some close =>
    if close ≤ lockIndex then .error "invalid-arguments"
    else if close < prefixSize then .error "intake.closed"
    else if prefixSize ≤ lockIndex then .error "intake.not-open"
    else .ok ()
  | none => if prefixSize ≤ lockIndex then .error "intake.not-open" else .ok ()

variable {lock size : Nat} {close : Option Nat}

theorem invalid_iff :
    check lock close size = .error "invalid-arguments" ↔
      ∃ c, close = some c ∧ c ≤ lock := by
  cases close with
  | none => by_cases before : size ≤ lock <;> simp [check, before]
  | some c =>
    by_cases invalid : c ≤ lock <;> by_cases closed : c < size <;> by_cases before : size ≤ lock <;>
      simp [check, invalid, closed, before]

theorem not_open_iff :
    check lock close size = .error "intake.not-open" ↔
      (∀ c, close = some c → lock < c) ∧ size ≤ lock := by
  cases close with
  | none => by_cases before : size ≤ lock <;> simp [check, before]
  | some c =>
    by_cases invalid : c ≤ lock <;> by_cases closed : c < size <;> by_cases before : size ≤ lock <;>
      simp [check, invalid, closed, before] <;> omega

theorem closed_iff :
    check lock close size = .error "intake.closed" ↔
      ∃ c, close = some c ∧ lock < c ∧ c < size := by
  cases close with
  | none => by_cases before : size ≤ lock <;> simp [check, before]
  | some c =>
    by_cases invalid : c ≤ lock <;> by_cases closed : c < size <;> by_cases before : size ≤ lock <;>
      simp [check, invalid, closed, before] <;> omega

theorem pass_iff :
    check lock close size = .ok () ↔ lock < size ∧ (∀ c, close = some c → size ≤ c) := by
  cases close with
  | none => by_cases before : size ≤ lock <;> simp [check, before] <;> omega
  | some c =>
    by_cases invalid : c ≤ lock <;> by_cases closed : c < size <;> by_cases before : size ≤ lock <;>
      simp [check, invalid, closed, before] <;> omega

end SafeVote.Format2.IntakePhase
