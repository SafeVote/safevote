import SafeVote.Format2.TallyLog
import SafeVote.Format2.PacketReader
import SafeVote.Format2.Attachments

/-! # Local framing for a complete format 2 sum tally

SVT1 carries opaque evidence. The verifier supplies the mode, definition
pin and election code independently. This transport assigns no meaning to
row types, proofs or totals. All integers are unsigned big-endian u32.
A frame is a length followed by exactly that many bytes. -/

namespace SafeVote.Format2.TallyWire
open Profile

def maxBytes := 16 * 1024 * 1024
/-- The uncharged definition, final note and framing words share 32 MiB. -/
def countyMaxBytes := Audit.Workload.county.bytes + 32 * 1024 * 1024

open PacketReader

private def parse (workload : Audit.Workload) : Reader (Bytes × Lifecycle.Input × TallyLog.Input) := do
  unless (← number) == 0x53565431 do throw "invalid-wire"
  -- Bound every list before reading any of its payloads.
  let nEntries ← count workload.entries
  let nCeremony ← count 256
  let nLeaves ← count workload.leaves
  let nChanges ← count (if workload = .county then 0 else nEntries)
  let nBallots ← count workload.ballots
  let nLifecycle ← count (if workload = .county then 2 else 256)
  let nCounts ← count (if workload = .county then 0 else 256)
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

private def readWith (workload : Audit.Workload) (input : Bytes) :
    Check (Bytes × Lifecycle.Input × TallyLog.Input) := do
  require (input.size ≤ (if workload = .county then countyMaxBytes else maxBytes)) "limits.exceeded"
  return (← (parse workload).run {input, remaining := workload.bytes, parts := workload.parts}).1

def read := readWith .preview

/-- Read the county rehearsal's closed SVT1 framing. The header admits up to
48,898 ballot and roll records, with zero replacement attachments and suffix rows. -/
def readCounty := readWith .county

/-- A verified unamended test election through its witnessed canvass close.
    The caller chooses the supported definition profile and supplies both pins. -/
structure Closed (caps : Definition.Caps) (pin code : Digest) where
  raw : Bytes
  base : Lifecycle.Input
  definition : Definition.Checked caps .test pin raw
  verified : Lifecycle.Checked definition code base

private def readClosedWith (workload : Audit.Workload) (caps : Definition.Caps)
    (pin code : Digest) (input : Bytes) : Check (Closed caps pin code) := do
  let (raw,base,suffix) ← readWith workload input
  require (suffix.rows.isEmpty && suffix.note == base.snapshot.note) "tally.suffix"
  let definition ← Definition.read caps .test pin raw
  let verified ← Lifecycle.verify definition code base workload
  return ⟨raw,base,definition,verified⟩

/-- At the close the zero-row suffix repeats the canvass checkpoint byte for byte. -/
def readClosed := readClosedWith .preview

/-- Require the same signed close, both independent pins and all lifecycle
checks under the county history budget. -/
def readClosedCounty := readClosedWith .county

end SafeVote.Format2.TallyWire
