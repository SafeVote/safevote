import CountyReport
import SafeVote.Format2.CountyElection
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.StreamIO

/-! Detached file sources for the two-stage county rehearsal. Each cursor
opens its file on first demand and advances only when the verifier pulls. -/
namespace CountyStreams
open SafeVote.Format2

private def openOnDemand (path : System.FilePath) (cursor : IO.Ref (Option IO.FS.Stream)) :
    IO IO.FS.Stream := do
  if let some input ← cursor.get then return input
  let input := IO.FS.Stream.ofHandle (← IO.FS.Handle.mk path .read)
  cursor.set (some input)
  return input

private def output (input : IO.FS.Stream) : IO (Option ByteArray) := do
  match ← (StreamIO.field input BallotPart.maxBytes "end-of-output").run with
  | .ok bytes => return some bytes
  | .error "end-of-output" => return none
  | .error code => throw (IO.userError code)

private def proof (input : IO.FS.Stream) (index : IO.Ref Nat) : IO (Option ShuffleTransport.Chunk) := do
  let limit := ShuffleTransport.chunkBytes
  let mut data ← input.read limit.toUSize
  if data.isEmpty then return none
  while data.size < limit do
    let more ← input.read (limit - data.size).toUSize
    if more.isEmpty then break
    data := data ++ more
  let i ← index.get
  index.set (i+1)
  return some ⟨i,data⟩

private def withStage {α : Type} (dir : System.FilePath) (stage : Nat)
    (run : MixReplay.Source IO → IO α) : IO α := do
  let outputs ← IO.mkRef none
  let raw ← IO.mkRef none
  let index ← IO.mkRef 0
  let stem := s!"stage-{stage}"
  try
    run {
      output := do output (← openOnDemand (dir / (stem ++ ".outputs")) outputs)
      proof := do proof (← openOnDemand (dir / (stem ++ ".proof")) raw) index }
  finally
    outputs.set none
    raw.set none

def withSources {α : Type} (dir : System.FilePath) (run : (Nat → MixReplay.Source IO) → IO α) :
    IO α :=
  withStage dir 0 fun first => withStage dir 1 fun second =>
    run fun
      | 0 => first
      | 1 => second
      | _ => ⟨throw (IO.userError "invalid-wire"),throw (IO.userError "invalid-wire")⟩

/-- Separate cursors for paired opening and the guardian-ordered fingerprint.
The second set opens only after the first pass checks the plaintexts. -/
def withFactors {α : Type} (dir : System.FilePath)
    (run : (Nat → IO (Option ByteArray)) → IO α) : IO α := do
  let handles ← #[0,1].mapM fun _ => IO.mkRef none
  try
    run fun i => do
      let some handle := handles[i]? | throw (IO.userError "invalid-wire")
      output (← openOnDemand (dir / s!"guardian-{i}.factors") handle)
  finally
    for handle in handles do handle.set none

end CountyStreams

open SafeVote SafeVote.Profile SafeVote.Format2

private def readFile (path : System.FilePath) (limit : Nat) : IO Bytes := do
  let size := (← path.metadata).byteSize.toNat
  unless size ≤ limit do throw (IO.userError "limits.exceeded")
  IO.FS.withFile path .read fun h => do
    let raw ← IO.ofExcept (← (StreamIO.readExact (.ofHandle h) size "invalid-wire").run)
    unless (← h.read 1).isEmpty do throw (IO.userError "invalid-wire")
    return raw

private def readPin (path : System.FilePath) : IO Digest := do
  let some text := String.fromUTF8? (← readFile path 65) | throw (IO.userError "invalid hex pin")
  let some raw := Hash.Sha256.Hex.decode? text.trimAscii.toString | throw (IO.userError "invalid hex pin")
  IO.ofExcept (DefinitionReport.digest raw)

/-- The signed suffix contains a sum, two stages, two openings, one ballot
report per range, and an open count. The stage and factor payloads are detached. -/
private def readRows (input : IO.FS.Stream) (ranges : Nat) : StreamIO.Session TallyLog.Input := do
  let note ← StreamIO.field input Log.maxNoteBytes
  let mut remaining := CountRow.maxBytes
  let mut rows := []
  for i in [:ranges+6] do
    let limit := if i == 0 || i == ranges+5 then CountRow.maxBytes
      else if i < 5 then headerLimit else BallotPart.maxBytes
    let entry ← StreamIO.field input (min remaining Log.maxEntryBytes)
    let body ← StreamIO.field input (min limit (remaining - entry.size))
    remaining := remaining - entry.size - body.size
    rows := (⟨entry,body⟩ : TallyLog.Row) :: rows
  unless (← input.read 1).isEmpty do throw "invalid-wire"
  return ⟨note,rows.reverse⟩

private def readExport (events : Bytes) (input : IO.FS.Stream) :
    StreamIO.Session CountyElection.Export := do
  let entry ← StreamIO.field input Log.maxEntryBytes
  let body ← StreamIO.field input headerLimit
  let placement ← StreamIO.field input ResultsExportWitness.maxBytes
  unless (← input.read 1).isEmpty do throw "invalid-wire"
  return ⟨events,entry,body,placement⟩

/-- The fixture directory includes the two test pins. Compare the two
authenticated counts and the export with this rehearsal's expected results. -/
def main (args : List String) : IO Unit := do
  let [name] := args | throw (IO.userError "expected a county fixture directory")
  let dir := System.FilePath.mk name
  let pin ← readPin (dir / "pin.hex")
  let code ← readPin (dir / "code.hex")
  let history ← readFile (dir / "history.svt") TallyWire.countyMaxBytes
  let closed ← IO.ofExcept (TallyWire.readClosedCounty Definition.openPreviewCaps pin code history)
  let n := closed.verified.counted.length
  let width := if n == 65 then 16 else CountyRanges.maxChunkRows
  let plan ← IO.ofExcept (CountyRanges.plan n width)
  let log ← IO.FS.withFile (dir / "rows.bin") .read fun h => do
    IO.ofExcept (← (readRows (.ofHandle h) plan.length).run)
  let events ← readFile (dir / "events.json") TallyWire.maxBytes
  let record ← IO.FS.withFile (dir / "export.bin") .read fun h => do
    IO.ofExcept (← (readExport events (.ofHandle h)).run)
  let checked ← CountyStreams.withSources dir fun stages =>
    CountyStreams.withFactors dir fun factors =>
      CountyStreams.withFactors dir fun reread => do
        IO.ofExcept (← (CountyElection.verifyFrom closed log width record ⟨stages,factors,reread⟩).run)
  let [sum] := checked.stages.sums.results | throw (IO.userError "expected one sum count")
  let [(group,totals)] := sum.groups | throw (IO.userError "expected one sum group")
  let [report] := checked.count.counts | throw (IO.userError "expected one open count")
  let body := report.signed.body
  let [kim,0,0,1] := totals | throw (IO.userError "unexpected county totals")
  let [("A",votes)] := body.writeIns.val.map (fun (name,value) => (name.val,value.toNat))
    | throw (IO.userError "unexpected write-in")
  unless sum.contest.val == "city" && body.contestId == sum.contest && group.ballots == n &&
      kim+1 == n && votes == 1 && body.totals.val.map UInt64.toNat == totals do
    throw (IO.userError "county count differs")
  let checkpoint := checked.exported.located.verified.checkpoint.size
  unless checked.stages.anchored.log.checkpoint.size == n+15+plan.length &&
      checked.exported.located.evidence.index.toNat == n+15+plan.length &&
      checkpoint == n+16+plan.length do throw (IO.userError "export position differs")
  let evidence ← IO.ofExcept (CountyReport.render checked)
  IO.println evidence.compress
  IO.println s!"Verified {n} ballots in {plan.length} ranges. Kim {kim}, A {votes}. Export checkpoint {checkpoint}."
