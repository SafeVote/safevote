import SafeVote.Format2.MixExport
import SafeVote.Format2.PacketReader

/-! Bounded in-memory SVU2 transport for one witnessed unit, its signed sum
and open counts, and its events export. Trust pins are supplied separately. -/
namespace SafeVote.Format2.MixPacket
open Profile PacketReader

structure Packet where
  history : Bytes
  tally : MixReports.Input
  events : Bytes
  entry : Bytes
  body : Bytes
  placement : Bytes

/-- The nested history, final tally note, all tally attachments, rendered file
and export evidence have separate budgets. One MiB covers framing words. -/
def maxBytes : Nat := TallyWire.maxBytes + Log.maxNoteBytes + CountRow.maxBytes +
  TallyWire.maxBytes + Log.maxEntryBytes + headerLimit + ResultsExportWitness.maxBytes + 1024 * 1024

private def row (bodyLimit : Nat) : Reader TallyLog.Row := do
  return ⟨← frame Log.maxEntryBytes, ← frame bodyLimit⟩

/-- Every eligible open unit has at most 64 counted ballots and each output
or guardian chunk contains at least one row. -/
private def chunks : Reader (Array Bytes) := do
  return (← many (← count 64) (frame BallotPart.maxBytes)).toArray

private def stage : Reader MixReplay.Attachment := do
  let header ← row headerLimit
  let outputs ← chunks
  let n ← count (ShuffleTransport.chunkCount (ShuffleCapacity.proofBytes 50000 256))
  let mut proof := #[]
  for i in [:n] do
    proof := proof.push ⟨i, ← frame ShuffleTransport.chunkBytes⟩
  return ⟨header, outputs, proof⟩

private def opening : Reader OpenRow.Attachment := do
  let r ← row headerLimit
  return ⟨r.raw, r.body, ← chunks⟩

private def ballotReport : Reader BallotsRow.Attachment := do
  let r ← row BallotPart.maxBytes
  return ⟨r.raw, r.body⟩

private def fields : Reader Packet := do
  unless (← number) == 0x53565532 do throw "invalid-wire"
  -- Anchor accepts at most 256 suffix rows in total. Narrow the remaining
  -- allowance at each section before reading or copying any payload.
  let sums ← count 256
  let stages ← count (min 64 (256 - sums))
  let openings ← count (min 64 (256 - sums - stages))
  let ballots ← count (min 64 (256 - sums - stages - openings))
  let counts ← count (256 - sums - stages - openings - ballots)
  let history ← frame TallyWire.maxBytes false
  let note ← frame Log.maxNoteBytes false
  let tally : MixReports.Input := ⟨← many sums (row CountRow.maxBytes), ← many stages stage,
    ← many openings opening, (← many ballots ballotReport).toArray, ← many counts (row CountRow.maxBytes), note⟩
  let events ← frame TallyWire.maxBytes false
  let entry ← frame Log.maxEntryBytes false
  let body ← frame headerLimit false
  let placement ← frame ResultsExportWitness.maxBytes false
  let cursor ← get
  unless cursor.pos == cursor.input.size do throw "invalid-wire"
  return ⟨history, tally, events, entry, body, placement⟩

def parse (input : Bytes) : Check Packet := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  return (← fields.run {input, remaining := CountRow.maxBytes}).1

structure Checked (pin code : Digest) where
  packet : Packet
  view : MixReports.View pin code packet.tally
  counted : MixReports.checkClosed pin code packet.history packet.tally = .ok view
  exported : MixExport.Verified view packet.events packet.entry packet.body packet.placement
  authenticated : MixExport.verify view packet.events packet.entry packet.body packet.placement = .ok exported

def read (pin code : Digest) (input : Bytes) : Check (Checked pin code) := do
  let packet ← parse input
  let ⟨view, counted⟩ ← OpenRow.witness (MixReports.checkClosed pin code packet.history packet.tally)
  let ⟨exported, authenticated⟩ ← OpenRow.witness
    (MixExport.verify view packet.events packet.entry packet.body packet.placement)
  return ⟨packet, view, counted, exported, authenticated⟩

/-- All evidence in the successful result came from this bounded packet. -/
theorem read_parsed {pin code input checked} (ok : read pin code input = .ok checked) :
    parse input = .ok checked.packet := by
  unfold read at ok
  obtain ⟨packet, parsed, rest⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨view, counted⟩, _, rest⟩ := Profile.Checked.bind_ok.mp rest
  obtain ⟨⟨exported, verified⟩, _, eq⟩ := Profile.Checked.bind_ok.mp rest
  cases eq
  exact parsed

end SafeVote.Format2.MixPacket
