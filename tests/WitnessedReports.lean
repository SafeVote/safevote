import SafeVote.Format2.WitnessedReports
import SafeVote.Format2.TallyWire

/-! The same two voter selections and signed close underpin all variants.
Changing the checkpoint alone can authorize an ordering, but each row must
still satisfy its own signature, chunk position and fingerprint checks. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def expect {α} : Check α → IO α
  | .ok value => pure value
  | .error why => throw (IO.userError why)

private def refuse {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}")
  | .error why => unless why == wanted do throw (IO.userError s!"expected {wanted}, got {why}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "bad digest length")

private def initialRows (raw : Bytes) : IO ShuffleTranscript.Rows := do
  let .ok (.array rows) := Cbor.decode ⟨16, 1024 * 1024⟩ raw
    | throw (IO.userError "bad shuffle input")
  rows.mapM fun row => do
    let .array pairs := row | throw (IO.userError "bad row")
    pairs.mapM fun pair => do
      let .array [.bytes a,.bytes b] := pair | throw (IO.userError "bad ciphertext")
      return (a,b)

def main : IO Unit := do
  let generated ← IO.Process.run {cmd := "node", args := #["tests/generate-views.ts","--open-unit"]}
  let lines ← (generated.trimAscii.toString.splitOn "\n").mapM fun l => do
    let some field := Log.readBase64 l.toUTF8 | throw (IO.userError "bad base64")
    pure field
  let (header,rest) := lines.splitAt 9
  let [pin,code,history,mixNote,note,unitID,east,west,rawInitial] := header
    | throw (IO.userError "missing closed history")
  let (attachments,rest) := rest.splitAt 16
  let [m0,b0,c0,c1,m1,b1,c2,c3,g0,d0,f0,f1,g1,d1,f2,f3] := attachments
    | throw (IO.userError "missing stage or opening")
  let (reports,rest) := rest.splitAt 11
  let [ballot0,body0,ballot1,body1,count,countBody,swapped,early,_,_,_] := reports
    | throw (IO.userError "missing open-only reports")
  let [sumRow,sumBody,combinedCount,combinedBody,combinedNote,
      wrongCount,wrongBody,wrongNote,wrongPrint,wrongPrintBody,wrongPrintNote] := rest.take 11
    | throw (IO.userError "missing joint sum and open reports")
  let (definition,base,unused) ← expect (TallyWire.read history)
  unless unused.rows.isEmpty do throw (IO.userError "history already contains tally rows")
  let code ← digest code
  let d ← expect (Definition.read {Definition.openPreviewCaps with roll := 3} .test (← digest pin) definition)
  let v ← expect (Lifecycle.verify d code base)
  let unit ← digest unitID
  let initial ← initialRows rawInitial
  let trackers := [← digest east, ← digest west]
  let contests : List Cbor.Token := [.of "city"]
  let reports : WitnessedReports.Input := {
    stages := [⟨m0,b0,#[c0,c1]⟩,⟨m1,b1,#[c2,c3]⟩]
    openings := [⟨g0,d0,#[f0,f1]⟩,⟨g1,d1,#[f2,f3]⟩]
    ballots := #[⟨ballot0,body0⟩,⟨ballot1,body1⟩]
    counts := [⟨count,countBody⟩]
    note }
  let combined := {reports with
    sums := [⟨sumRow,sumBody⟩]
    counts := [⟨combinedCount,combinedBody⟩]
    note := combinedNote}
  let run := WitnessedReports.verify v unit trackers initial contests
  let ok ← expect (run combined)
  unless ok.anchored.log.checkpoint.size == 21 && ok.stages.size == 2 &&
      ok.tables.length == 2 && ok.ballots.size == 2 && ok.counts.length == 1 &&
      ok.reports.all (·.unknown.isEmpty) do
    throw (IO.userError "missing signed unit or report")
  let good ← expect (run reports)
  unless good.anchored.log.checkpoint.size == 20 do throw (IO.userError "incorrect open-only checkpoint")
  refuse (run {reports with note := mixNote}) "log.root"
  refuse (run {reports with note := early}) "log.root"
  refuse (run {reports with ballots := reports.ballots.reverse}) "log.root"
  refuse (run {reports with ballots := reports.ballots.reverse, note := swapped}) "tally.input"
  refuse (run {combined with counts := reports.counts}) "log.root"

  let state := combined.beforeCounts (TallyLog.start v)
  let read := WitnessedReports.checkCounts d.election.authorities v.valid code state
  let changed := {combined with counts := [⟨wrongCount,wrongBody⟩], note := wrongNote}
  let _ ← expect (TallyLog.anchor v changed.log)
  let changedBodies ← expect (read changed.counts)
  unless changedBodies.val.map (·.signed.body.totals.val) != ok.counts.map (·.totals.val) do
    throw (IO.userError "expected an authenticated alternative total")
  let changedHash := {combined with counts := [⟨wrongPrint,wrongPrintBody⟩], note := wrongPrintNote}
  let _ ← expect (TallyLog.anchor v changedHash.log)
  refuse (read changedHash.counts) "log.fingerprint"
  refuse (read [⟨combinedCount,wrongBody⟩]) "row.body-digest"
  IO.println "Verified witnessed shuffle, guardian openings, ballot reports and count placement with and without a sum prefix."
