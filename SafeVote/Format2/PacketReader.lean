import SafeVote.Format2.HistoryWire

/-! Shared bounded framing of public election evidence. Counts and lengths
are unsigned big-endian words. Each caller sets the payload allowance. -/
namespace SafeVote.Format2.PacketReader
open Profile

structure Cursor where
  input : Bytes
  pos : Nat := 0
  /-- The same payload budget as Audit.fits, including lifecycle bodies. -/
  remaining : Nat := 4 * 1024 * 1024
  parts : Nat := 4096

abbrev Reader := StateT Cursor (Except String)

def number : Reader Nat := do
  let s ← get
  unless s.pos + 4 ≤ s.input.size do throw "invalid-wire"
  set {s with pos := s.pos + 4}
  return HistoryWire.word s.input s.pos

def count (limit : Nat) : Reader Nat := do
  let n ← number
  unless n ≤ limit do throw "limits.exceeded"
  return n

/-- Never copy before checking the declared length against the field's
    cap, its section's remaining budget and the actual end of the buffer. -/
def frame (limit : Nat) (budgeted := true) : Reader Bytes := do
  let n ← count limit
  let s ← get
  let cost := if budgeted then n else 0
  unless cost ≤ s.remaining do throw "limits.exceeded"
  unless s.pos + n ≤ s.input.size do throw "invalid-wire"
  set {s with pos := s.pos + n, remaining := s.remaining - cost}
  return s.input.extract s.pos (s.pos + n)

def many {α : Type} (n : Nat) (readOne : Reader α) : Reader (List α) := do
  let mut acc := []
  for _ in [:n] do acc := (← readOne) :: acc
  return acc.reverse

def ballot : Reader LockedLog.Earlier := do
  let header ← frame headerLimit
  let credential ← frame headerLimit
  let n ← count 256
  let s ← get
  unless n ≤ s.parts do throw "limits.exceeded"
  set {s with parts := s.parts - n}
  return ⟨header, credential, ← many n (frame BallotPart.maxBytes)⟩

end SafeVote.Format2.PacketReader
