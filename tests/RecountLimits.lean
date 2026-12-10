import SafeVote.Box.Recount

/-! Check the admission guard without making a four-billion-line fixture. -/
open Lean SafeVote.Box SafeVote.Profile

-- The last available slot still reaches receipt validation.
example (b : Board) (complete : b.complete = true) (n : b.count = 2^32 - 2) (packet : Json) :
    b.admit packet .null = .error "invalid-receipt" := by
  simp [Board.admit, complete, n, require, ticket]
  rfl

-- Once the count fills its unsigned word, refusal precedes all ticket and ballot checks.
example (b : Board) (full : 2^32 - 1 ≤ b.count) (packet receipt : Json) :
    b.admit packet receipt = .error "invalid-record-size" := by
  simp [Board.admit, Nat.not_lt.mpr full, require]
  rfl
