import SafeVote.Format2.OpenTally

/-! # SVU1 bounded open tally

All lengths and counts are unsigned big-endian four-byte integers. The header
declares the numbers of sum rows, units and open counts, followed by frames
for the closed SVT1 and final checkpoint. The sum rows, units and open counts
follow in order. Each unit gives three counts (stages, openings, ballot reports)
followed by those sections. Each row has an entry frame and a body frame.
Stage and opening rows also have a chunk count and one frame per chunk.

The signed definition and closed audit determine the required units and
contests. The packet supplies the original evidence for OpenTally.checkClosed. -/
namespace SafeVote.Format2.OpenTallyWire
open Profile PacketReader

/-- Separate allowances for the 16 MiB closed history, 64 MiB of attachments,
    1 MiB final checkpoint and 1 MiB of framing. -/
def maxBytes := TallyWire.maxBytes + CountRow.maxBytes + Log.maxNoteBytes + 1024 * 1024

private def row (bodyLimit : Nat) : Reader TallyLog.Row := do
  return ⟨← frame Log.maxEntryBytes,← frame bodyLimit⟩

private def attachment : Reader OpenRow.Attachment := do
  let b ← row headerLimit
  -- Every accepted chunk contains a final-stage row, and a unit has at most 64 rows.
  let n ← count 64
  let chunks ← many n (frame BallotPart.maxBytes)
  return ⟨b.raw,b.body,chunks.toArray⟩

private def ballotRow : Reader BallotsRow.Attachment := do
  let b ← row BallotPart.maxBytes
  return ⟨b.raw,b.body⟩

private def parse : Reader (Bytes × OpenTally.Input) := do
  unless (← number) == 0x53565531 do throw "invalid-wire"
  let nSums ← count 256
  let nUnits ← count 256
  let nCounts ← count (256 - nSums)
  let history ← frame TallyWire.maxBytes false
  let note ← frame Log.maxNoteBytes false
  let sums ← many nSums (row CountRow.maxBytes)
  let mut remainingRows := 256 - nSums - nCounts
  let mut units := []
  for _ in [:nUnits] do
    let stages ← count (min 64 remainingRows)
    let openings ← count (min 64 (remainingRows - stages))
    let ballots ← count (min 64 (remainingRows - stages - openings))
    remainingRows := remainingRows - stages - openings - ballots
    let unit : WitnessedReports.UnitInput := ⟨← many stages attachment,← many openings attachment,
      (← many ballots ballotRow).toArray⟩
    units := unit :: units
  let counts ← many nCounts (row CountRow.maxBytes)
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return (history,⟨sums,units.reverse,counts,note⟩)

/-- Parse only the bounded transport. A producer receives an empty note and
    a prefix of the count rows. Verification requires the complete suffix. -/
def unpack (input : Bytes) : Check (Bytes × OpenTally.Input) := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  return (← parse.run {input, remaining := CountRow.maxBytes}).1

/-- Decode the transport, then authenticate the close and complete mixed tally
    against both external pins. In particular, readClosed refuses a nested
    SVT1 which already contains count rows or substitutes its final checkpoint. -/
def read (pin code : Digest) (input : Bytes) :
    Check ((x : OpenTally.Input) × OpenTally.View pin code x) := do
  let (history,x) ← unpack input
  return ⟨x,← OpenTally.checkClosed pin code history x⟩

end SafeVote.Format2.OpenTallyWire
