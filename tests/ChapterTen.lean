import SafeVote.Format2.FileExport
import SafeVote.Format2.DefinitionReport

open SafeVote SafeVote.Format2 SafeVote.Profile

private def pin (s : String) : IO Digest := do
  let some raw := Hash.Sha256.Hex.decode? s | throw (IO.userError "invalid fixture hex")
  IO.ofExcept (DefinitionReport.digest raw)

private def refuses {α} (code : String) : Check α → IO Unit
  | .ok _ => throw (IO.userError s!"expected {code}, got acceptance")
  | .error reason => unless reason == code do throw (IO.userError s!"expected {code}, got {reason}")

private def shuffle : IO Authorities.Signer := do
  let expected ← pin "e664c34e50e6a88e513648fc66c6fd8917883bfd099a4d0586f81b4a4d4ce2c1"
  let code ← pin "8656ac8a6dad2d07b7bdd72521fa20e0926a71973c5a2550af071a1a34813623"
  let packet ← IO.FS.readBinFile "tests/fixtures/wire-open-counts/mixed-units.svu"
  let ⟨input,view⟩ ← IO.ofExcept (OpenTallyWire.read expected code packet)
  let [unit,_] := view.tally.plan | throw (IO.userError "expected two mix units")
  let [supplied,_] := input.units | throw (IO.userError "expected two supplied units")
  unless unit.contests.map (fun c => (c.shape.id.val, c.shape.columns)) ==
      [("city",2),("library",2)] do throw (IO.userError "unexpected contest layout")
  let evidence :: _ := view.tally.evidence | throw (IO.userError "missing opened unit")
  let ballots := evidence.opened.bodies.toList.flatMap (fun body => body.ballots.val)
  let [left, right] := ballots | throw (IO.userError "expected two opened ballots")
  let [cityA, libraryA] := left.marks.val | throw (IO.userError "expected both contests")
  let [cityB, libraryB] := right.marks.val | throw (IO.userError "expected both contests")
  let marks := fun (ms : BallotsRow.Items UInt64 0) => ms.val.map UInt64.toNat
  let totals := fun (x y : List Nat) => x.zipWith Nat.add y
  unless marks cityA != marks cityB && marks libraryA != marks libraryB &&
      totals (marks cityA ++ marks libraryA) (marks cityB ++ marks libraryB) ==
      totals (marks cityB ++ marks libraryA) (marks cityA ++ marks libraryB) do
    throw (IO.userError "fixture must change ballot choices while preserving all four totals")
  let authorities := view.closed.definition.election.authorities
  let stages ← IO.ofExcept (MixRow.readSignedStages authorities code unit.id unit.trackers 4 supplied.stages)
  let some first := stages[0]? | throw (IO.userError "missing first stage")
  let context := ShuffleChain.context (WitnessedReports.scope view.closed.verified unit.id)
    0 (MixRow.firstInput code unit.id unit.trackers) first
  let verify := fun rows => ShuffleTranscript.verify context unit.initial rows first.proof
  let rows := ShuffleChain.rows first
  let _ ← IO.ofExcept (verify rows)
  let [[a,b,c,d],[e,f,g,h]] := rows | throw (IO.userError "expected two four-column rows")
  -- Each column retains both original ciphertexts. Exchange the whole city
  -- contest between rows while leaving both library selections in place.
  let changed := [[e,f,c,d],[a,b,g,h]]
  unless rows != changed && rows.reverse != changed do throw (IO.userError "expected a split ballot")
  refuses "proof.shuffle" (verify changed)
  let second :: _ := authorities.canvass | throw (IO.userError "missing second fixture signer")
  return second

private def exportQuorum (second : Authorities.Signer) : IO Unit := do
  let data ← IO.FS.readBinFile "tests/fixtures/results-export.bin"
  let expected ← IO.ofExcept (DefinitionReport.digest (data.extract 0 32))
  let code ← IO.ofExcept (DefinitionReport.digest (data.extract 32 64))
  let input := data.extract 64 data.size
  let parse : PacketReader.Reader (Bytes × Bytes × Bytes) := do
    let field := PacketReader.frame input.size false
    return (← field, ← field, ← field)
  let ((record,entry,body), _) ← IO.ofExcept (parse.run {input})
  let view ← IO.ofExcept (TallyReport.read .test expected code record)
  let text ← IO.ofExcept (ResultsExport.render view "2026-01-02T12:00:00Z")
  let file := text.toUTF8.push 10
  let a := view.definition.election.authorities
  let [signer] := a.canvass | throw (IO.userError "expected one canvass signer")
  unless a.canvassThreshold == 1 && signer.recordKey.pub != second.recordKey.pub do
    throw (IO.userError "expected two distinct fixture keys")
  -- The same intact signature verifies at index zero in both test rosters.
  -- Only the required number of signatures changes.
  let roster := {a with canvass := [signer, second]}
  let check := fun threshold => FileExport.verifyRow .results {roster with canvassThreshold := threshold}
    code file entry body
  let _ ← IO.ofExcept (check 1)
  refuses "export.signature" (check 2)
  refuses "export.mismatch" (FileExport.verifyRow .results roster code (file.push 0) entry body)

def main : IO Unit := do
  exportQuorum (← shuffle)
  IO.println "Whole-contest exchange: proof.shuffle. Intact signature below quorum: export.signature. Changed file: export.mismatch."
