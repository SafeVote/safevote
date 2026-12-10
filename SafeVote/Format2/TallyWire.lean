import SafeVote.Format2.TallyLog
import SafeVote.Format2.HistoryWire
import SafeVote.Format2.Attachments

/-! # Local framing for a complete format 2 sum tally

SVT1 carries opaque evidence. The verifier supplies the mode, definition
pin and election code independently. This transport assigns no meaning to
row types, proofs or totals. All integers are unsigned big-endian u32.
A frame is a length followed by exactly that many bytes. -/

namespace SafeVote.Format2.TallyWire
open Profile

def maxBytes := 16 * 1024 * 1024

private structure Cursor where
  input : Bytes
  pos : Nat := 0
  /-- The same payload budget as Audit.fits, including lifecycle bodies. -/
  remaining : Nat := 4 * 1024 * 1024
  parts : Nat := 4096

private abbrev Reader := StateT Cursor (Except String)

private def number : Reader Nat := do
  let s ← get
  unless s.pos + 4 ≤ s.input.size do throw "invalid-wire"
  set {s with pos := s.pos + 4}
  return HistoryWire.word s.input s.pos

private def count (limit : Nat) : Reader Nat := do
  let n ← number
  unless n ≤ limit do throw "limits.exceeded"
  return n

/-- Never copy before checking the declared length against the field's
    cap, its section's remaining budget and the actual end of the buffer. -/
private def frame (limit : Nat) (budgeted := true) : Reader Bytes := do
  let n ← count limit
  let s ← get
  let cost := if budgeted then n else 0
  unless cost ≤ s.remaining do throw "limits.exceeded"
  unless s.pos + n ≤ s.input.size do throw "invalid-wire"
  set {s with pos := s.pos + n, remaining := s.remaining - cost}
  return s.input.extract s.pos (s.pos + n)

private def many {α : Type} (n : Nat) (readOne : Reader α) : Reader (List α) := do
  let mut acc := []
  for _ in [:n] do acc := (← readOne) :: acc
  return acc.reverse

private def ballot : Reader LockedLog.Earlier := do
  let header ← frame headerLimit
  let credential ← frame headerLimit
  let n ← count 256
  let s ← get
  unless n ≤ s.parts do throw "limits.exceeded"
  set {s with parts := s.parts - n}
  return ⟨header, credential, ← many n (frame BallotPart.maxBytes)⟩

private def parse : Reader (Bytes × Lifecycle.Input × TallyLog.Input) := do
  unless (← number) == 0x53565431 do throw "invalid-wire"
  -- Bound every list before reading any of its payloads.
  let nEntries ← count 256
  let nCeremony ← count 256
  let nLeaves ← count 64
  let nChanges ← count nEntries
  let nBallots ← count 256
  let nLifecycle ← count 256
  let nCounts ← count 256
  let definition ← frame Authorities.maxBytes false
  let note ← frame Log.maxNoteBytes
  let lock ← frame headerLimit
  let head ← frame maxBytes
  let finalNote ← frame Log.maxNoteBytes false
  let entries ← many nEntries (frame Log.maxEntryBytes)
  let ceremony ← many nCeremony (frame headerLimit)
  let leaves ← many nLeaves (do return (← frame headerLimit, ← frame headerLimit))
  let changes ← many nChanges (do return (← number, ← frame headerLimit, ← frame headerLimit))
  let ballots ← many nBallots ballot
  let bodies ← many nLifecycle (frame headerLimit)
  let suffix ← many nCounts (do
    return TallyLog.Row.mk (← frame Log.maxEntryBytes false) (← frame maxBytes false))
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  let rows ← liftM (Attachments.attach entries changes)
  return (definition, ⟨⟨rows, ceremony, note, lock, head, leaves, ballots⟩, bodies⟩, ⟨finalNote, suffix⟩)

def read (input : Bytes) : Check (Bytes × Lifecycle.Input × TallyLog.Input) := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  return (← parse.run {input}).1

end SafeVote.Format2.TallyWire
