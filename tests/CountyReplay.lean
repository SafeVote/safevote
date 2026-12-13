import Lean.Data.Json
import SafeVote.Format2.CountyMixInput
import SafeVote.Format2.MixRow
import SafeVote.Format2.TallyWire

/-! Replay a signed county-format close, compare its ordered trackers with
the independent generator, and publish the verified input matrix for the mixer. -/
open Lean SafeVote SafeVote.Profile SafeVote.Format2

private def readBounded (path : System.FilePath) (limit : Nat) : IO Bytes := do
  let size := (← path.metadata).byteSize.toNat
  unless size ≤ limit do throw (IO.userError s!"{path}: input exceeds {limit} bytes")
  IO.FS.withFile path .read fun h => do
    let b ← h.read size.toUSize
    unless b.size == size && (← h.read 1).isEmpty do throw (IO.userError s!"{path}: size changed")
    return b

private def pinFrom (path : System.FilePath) : IO Digest := do
  let some text := String.fromUTF8? (← readBounded path 65) | throw (IO.userError "invalid hex pin")
  let some raw := Hash.Sha256.Hex.decode? text.trimAscii.toString | throw (IO.userError "invalid hex pin")
  if h : raw.size = 32 then return ⟨raw,h⟩ else throw (IO.userError "wrong pin length")

/-- Write one five-cell row at a time. The digest in the metadata covers the
outer array header and the exact row bytes written to the file. -/
private def writeMatrix (path : System.FilePath) (n : Nat) (matrix : ShuffleTranscript.Rows) : IO (Nat × Bytes) :=
  IO.FS.withFile path .write fun h => do
    let header := Cbor.head 4 n
    h.write header
    let mut digest := Sig.Sha256Prefix.prepareMany header
    for row in matrix do
      let bytes := Cbor.encode (.array (row.map fun (a,b) => ContestProof.pair a b))
      h.write bytes
      digest := digest.feed bytes
    h.flush
    return (digest.length, Sig.Sha256Prefix.finishMany digest .empty)

def main (args : List String) : IO Unit := do
  let [directory,size] := args | throw (IO.userError "usage: CountyReplay DIR 2|65|48898")
  unless ["2","65","48898"].contains size do throw (IO.userError "expected 2, 65 or 48898 voters")
  let some n := size.toNat? | throw (IO.userError "invalid voter count")
  let dir := System.FilePath.mk directory
  let start ← IO.monoMsNow
  let pin ← pinFrom (dir / "pin.hex")
  let code ← pinFrom (dir / "code.hex")
  let expectedTrackers ← readBounded (dir / "trackers.bin") (32*n)
  unless expectedTrackers.size == 32*n do throw (IO.userError "wrong number of tracker bytes")
  let history ← readBounded (dir / "history.svt") TallyWire.countyMaxBytes
  let historyBytes := history.size
  let loaded ← IO.monoMsNow
  let closed ← IO.ofExcept (TallyWire.readClosedCounty Definition.openPreviewCaps pin code history)
  let v := closed.verified
  let tip := v.admitted.view.witnessed.log.checkpoint
  let cast := v.record.ballots.length
  let counted := v.counted.length
  let registered := v.admitted.roster.head.size.toNat
  unless registered == n && cast == n && counted == n && tip.size == n+9 &&
      v.record.voting.position == n+7 && v.record.canvass.position == n+8 do
    throw (IO.userError "unexpected witnessed history, turnout or close positions")
  let verified ← IO.monoMsNow
  let unit ← IO.ofExcept (CountyMixInput.derive v)
  let [shape] := unit.shapes | throw (IO.userError "expected one contest in the derived unit")
  let rows := unit.initial.length
  unless shape.bound == 1 && shape.votesAllowed == 1 && shape.columns == 4 && shape.textCiphertexts == 1 &&
      rows == n && unit.initial.all (fun row => row.length == 5) &&
      unit.trackers.length == n do throw (IO.userError "unexpected contest or matrix dimensions")
  for tracker in unit.trackers, i in [:n] do
    unless tracker.val == expectedTrackers.extract (32*i) (32*(i+1)) do
      throw (IO.userError s!"independent tracker differs at row {i}")
  let stageZero := MixRow.firstInput code unit.id unit.trackers
  let derived ← IO.monoMsNow
  let pid ← IO.Process.getPID
  let temporary := dir / s!"matrix.cbor.{pid}.tmp"
  let (matrixBytes, matrixDigest) ← try
    let result ← writeMatrix temporary rows unit.initial
    IO.FS.rename temporary (dir / "matrix.cbor")
    pure result
  finally
    if ← temporary.pathExists then IO.FS.removeFile temporary
  let finished ← IO.monoMsNow
  let hex := Hash.Sha256.Hex.encode
  let metadata := Json.mkObj [
    ("definitionPin", toJson (hex pin.val)), ("electionCode", toJson (hex code.val)),
    ("historyRoot", toJson (hex tip.root)), ("canvassRoot", toJson (hex v.canvass.body.root.val)),
    ("unit", toJson (hex unit.id.val)), ("key", toJson (hex v.admitted.result.keys.jointBytes)),
    ("stageZeroInput", toJson (hex stageZero.val)), ("registered", toJson registered),
    ("cast", toJson cast), ("counted", toJson counted), ("entries", toJson tip.size),
    ("votingClosePosition", toJson v.record.voting.position), ("canvassClosePosition", toJson v.record.canvass.position),
    ("rows", toJson rows), ("columns", toJson (shape.columns + shape.textCiphertexts)),
    ("historyBytes", toJson historyBytes), ("matrixBytes", toJson matrixBytes), ("matrixSha256", toJson (hex matrixDigest)),
    ("phaseMs", Json.mkObj [("read", toJson (loaded-start)), ("verifyClosed", toJson (verified-loaded)),
      ("deriveAndCheckTrackers", toJson (derived-verified)), ("writeAndHashMatrix", toJson (finished-derived))])]
  let report := metadata.compress
  let reportPath := dir / s!"replay.json.{pid}.tmp"
  try
    IO.FS.writeFile reportPath (report ++ "\n")
    IO.FS.rename reportPath (dir / "replay.json")
  finally
    if ← reportPath.pathExists then IO.FS.removeFile reportPath
  IO.println report
