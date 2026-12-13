import SafeVote.Format2.CountyStages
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
report per range, and an open count. Only the stage payloads are detached. -/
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

/-- Test pins come from the fixture directory. Verify through the second
shuffle only. The packet test covers the openings, count and export. -/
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
  let checked ← CountyStreams.withSources dir fun sources => do
    IO.ofExcept (← (CountyStages.verifyFrom closed log width sources).run)
  IO.println s!"Verified both detached shuffles for {n} ballots in {checked.final.chunks.size} ranges."
