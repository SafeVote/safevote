import SafeVote.Format2.CountyMixInput
import SafeVote.Format2.CountyRanges
import SafeVote.Format2.MixReplay
import SafeVote.Format2.WitnessedReports
import SafeVote.Format2.TallyWire
import SafeVote.Format2.Tally

/-! Replay the two county shuffles from the signed canvass and witnessed log.
The stage files supply ciphertexts and proofs. The other suffix entries are
checked for placement, public role and body digest. Later readers check the
remaining signatures and the count. -/
namespace SafeVote.Format2.CountyStages
open Profile

private def header (row : TallyLog.Row) (kind : String) (version : UInt64) : Check LogEntry := do
  let e ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ row.raw
  require (e.critical && e.rowType.val == kind && e.version == version) "tally.rows"
  require (e.bodyDigest.val == sha row.body) "row.body-digest"
  return e

private def countHeader (row : TallyLog.Row) (contest path : String) : Check Unit := do
  let e ← header row "count-row" 1
  let [.text c,.text p] := e.publicFields | throw "row.public"
  require (c == contest && p == path) "row.public"

private def openingHeader (row : TallyLog.Row) (unit : Digest) : Check Unit := do
  let e ← header row "open-row" 1
  let [.bytes u,.uint _] := e.publicFields | throw "row.public"
  require (u == unit.val) "row.public"

/-- Stage entries at positions one and two in the suffix, counted from zero. -/
def stageHeaders (log : TallyLog.Input) := (log.rows.drop 1).take 2

def sumRows (log : TallyLog.Input) := log.rows.take 1

/-- Check the exact suffix shape, including a consecutive ballot-report index
    per planned range and distinct sum/open count roles for the same contest. -/
def checkLayout (unit : MixInput.Prepared) (reports : Nat) (log : TallyLog.Input) : Check Unit := do
  let [contest] := unit.contests | throw "tally.unit"
  let sum :: first :: second :: openA :: openB :: tail := log.rows | throw "tally.rows"
  let (ballots,counts) := tail.splitAt reports
  let [last] := counts | throw "tally.rows"
  countHeader sum contest.shape.id.val "sum"
  let _ ← header first "mix-row" 2
  let _ ← header second "mix-row" 2
  openingHeader openA unit.id
  openingHeader openB unit.id
  for row in ballots, i in [:reports] do
    let e ← header row "ballots-row" 1
    let [.bytes u,.uint index] := e.publicFields | throw "row.public"
    require (u == unit.id.val && index.toNat == i) "row.public"
  countHeader last contest.shape.id.val "open"

variable {pin code : Digest}

structure Checked (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (log : TallyLog.Input) (chunkRows : Nat) where
  county : closed.verified.workload = .county
  anchored : TallyLog.Anchored closed.verified log
  unit : MixInput.Prepared
  source : CountyMixInput.Source closed.verified unit
  ranges : List CountyRanges.Range
  planned : CountyRanges.plan closed.verified.counted.length chunkRows = .ok ranges
  layout : checkLayout unit ranges.length log = .ok ()
  sums : Tally.OrderedPrefix closed.verified (sumRows log)
  full : (sumRows log).length = (Tally.declared closed.definition).length
  final : OpenRow.SuppliedStage
  shuffled : MixReplay.Accepted closed.definition.election.authorities
    (WitnessedReports.scope closed.verified unit.id) unit.trackers unit.initial (stageHeaders log) final
  chunkLengths : final.chunks.toList.map Array.size = ranges.map CountyRanges.Range.length

/-- The final matrix contains exactly as many rows as the signed canvass
    counted, including a possible short final chunk. -/
theorem Checked.rows {closed : TallyWire.Closed Definition.openPreviewCaps pin code}
    {log chunkRows} (ok : Checked closed log chunkRows) :
    (ok.final.chunks.toList.map Array.size).sum = closed.verified.counted.length := by
  rw [ok.chunkLengths]
  have count := congrArg List.length (CountyRanges.coverage ok.planned)
  simpa [List.length_flatMap, List.map_map, CountyRanges.Range.indices] using count

/-- All row roles and both signed stage headers are bound to the suffix before
    reading external files. The returned final matrix retains the planned
    boundaries for the subsequent guardian and ballot-report checks. -/
def verifyFrom [Monad m] (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (log : TallyLog.Input) (chunkRows : Nat) (files : Nat → MixReplay.Source m) :
    ExceptT String m (Checked closed log chunkRows) := do
  if county : closed.verified.workload = .county then
    let ⟨ranges,planned⟩ ← ofExcept (OpenRow.witness
      (CountyRanges.plan closed.verified.counted.length chunkRows))
    let anchored ← ofExcept (TallyLog.anchor closed.verified log)
    let ⟨unit,derived⟩ ← ofExcept (OpenRow.witness (CountyMixInput.derive closed.verified))
    let ⟨(),layout⟩ ← ofExcept (OpenRow.witness (checkLayout unit ranges.length log))
    -- Check the signed sum before pulling any open-tally evidence (§12.2).
    if full : (sumRows log).length = (Tally.declared closed.definition).length then
      let sums ← ofExcept (Tally.orderedPrefix closed.verified (sumRows log))
      let ⟨final,shuffled⟩ ← MixReplay.verifyFrom closed.definition.election.authorities
        (WitnessedReports.scope closed.verified unit.id) unit.trackers unit.initial (stageHeaders log) files
      if lengths : final.chunks.toList.map Array.size = ranges.map CountyRanges.Range.length then
        return ⟨county,anchored,unit,CountyMixInput.derive_source derived,ranges,planned,layout,
          sums,full,final,shuffled,lengths⟩
      throw "tally.input"
    throw "tally.rows"
  throw "class.unsupported"

end SafeVote.Format2.CountyStages
