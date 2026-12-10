import SafeVote.Format2.LockedLog

/-! # Local transport for the history of a recorded ballot

The old evidence ends immediately after the selected parts. A nonempty
history starts with SVH1. Counts and lengths are big-endian u32 values.
The signed log decides which bodies must be present. The transport cannot
select a smaller set of amendments or skip earlier ballot headers. -/

namespace SafeVote.Format2.HistoryWire
open Profile

def word (input : Bytes) (pos : Nat) : Nat :=
  num (input.extract pos (pos + 4))

private def number (input : Bytes) (pos : Nat) : Check Nat := do
  require (pos + 4 ≤ input.size) "invalid-wire"
  return word input pos

private def field (input : Bytes) (pos : Nat) : Check (Bytes × Nat) := do
  let size ← number input pos
  let start := pos + 4
  require (start + size ≤ input.size) "invalid-wire"
  return (input.extract start (start + size), start + size)

/-- Count is bounded by the caller before starting the loop. Return the
    cursor so that the next section must start at the first unread byte. -/
def fields (input : Bytes) (start count : Nat) : Check (List Bytes × Nat) := do
  let mut pos := start
  let mut acc := []
  for _ in [:count] do
    let (bytes, next) ← field input pos
    acc := bytes :: acc
    pos := next
  return (acc.reverse, pos)

structure History where
  changes : List (Nat × Bytes × Bytes)
  earlier : List LockedLog.Earlier

/-- Each change refers to a log position. Earlier ballot headers are
    consumed in order by LockedLog.events, including other handles. -/
def read (input : Bytes) (start entries index : Nat) : Check History := do
  if start == input.size then return ⟨[], []⟩
  require ((← number input start) == 0x53564831) "invalid-wire"
  let changes ← number input (start + 4)
  let earlier ← number input (start + 8)
  require (changes + earlier > 0) "invalid-wire"
  require (entries ≤ 4096 && index < entries && changes + earlier < entries &&
    earlier ≤ index) "limits.exceeded"
  let mut pos := start + 12
  let mut amendments := []
  for _ in [:changes] do
    let location ← number input pos
    let (body, next) ← field input (pos + 4)
    let (credential, after) ← field input next
    amendments := (location, body, credential) :: amendments
    pos := after
  let mut headers := []
  let mut remaining := 4096
  for _ in [:earlier] do
    let (header, next) ← field input pos
    let (credential, after) ← field input next
    let count ← number input after
    require (count ≤ 256 && count ≤ remaining) "limits.exceeded"
    remaining := remaining - count
    let (parts, last) ← fields input (after + 4) count
    headers := (⟨header, credential, parts⟩ : LockedLog.Earlier) :: headers
    pos := last
  require (pos == input.size) "invalid-wire"
  return ⟨amendments.reverse, headers.reverse⟩

end SafeVote.Format2.HistoryWire
