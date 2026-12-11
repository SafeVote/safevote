import SafeVote.Format2.OpenTally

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

private def load (flag : String) : IO (List Bytes) := do
  let generated ← IO.Process.run {cmd := "node", args := #["tests/generate-views.ts",flag]}
  (generated.trimAscii.toString.splitOn "\n").mapM fun l => do
    let some field := Log.readBase64 l.toUTF8 | throw (IO.userError "bad base64")
    pure field

private def election (substituted : Bool) : IO Unit := do
  let lines ← load (if substituted then "--open-unit-substituted" else "--open-unit")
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
  let pin ← digest pin
  refuse (Definition.read Definition.profileCaps .test pin definition) "class.unsupported"
  let d ← expect (Definition.read Definition.openPreviewCaps .test pin definition)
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
  let tally : OpenTally.Input := ⟨combined.sums,[combined.toUnitInput],combined.counts,combined.note⟩
  refuse (Tally.candidate v combined.sums) "class.unsupported"
  if substituted then
    -- A valid proof over a superseded West ballot, with the current tracker.
    -- Replaying it against the counted inputs is the first required refusal.
    unless ok.counts.map (·.totals.val) == [[2,0]] do throw (IO.userError "wrong alternate result")
    refuse (OpenTally.verify v tally) "proof.shuffle"
    return
  let view ← expect (OpenTally.checkClosed pin code history tally)
  let [p] := view.tally.plan | throw (IO.userError "expected one derived unit")
  unless p.id == unit && p.trackers == trackers && p.initial == initial &&
      view.tally.reports.map (·.signed.body.totals.val) == [[1,1]] &&
      view.tally.anchored.log.checkpoint.size == 21 do
    throw (IO.userError "selected input or dual count changed")
  refuse (OpenTally.verify v {tally with sums := [], counts := reports.counts, note := note}) "tally.rows"
  refuse (OpenTally.verify v {tally with units := List.replicate 257 combined.toUnitInput}) "limits.exceeded"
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
  refuse (OpenTally.verify v {tally with counts := changed.counts, note := changed.note}) "tally.totals"
  let changedBodies ← expect (read changed.counts)
  unless changedBodies.val.map (·.signed.body.totals.val) != ok.counts.map (·.totals.val) do
    throw (IO.userError "expected an authenticated alternative total")
  let changedHash := {combined with counts := [⟨wrongPrint,wrongPrintBody⟩], note := wrongPrintNote}
  let _ ← expect (TallyLog.anchor v changedHash.log)
  refuse (read changedHash.counts) "log.fingerprint"
  refuse (read [⟨combinedCount,wrongBody⟩]) "row.body-digest"

private def empty : IO Unit := do
  let [pin,code,history,s,sb,o,ob,note,wrong,wb,badNote] ← load "--open-empty"
    | throw (IO.userError "bad empty fixture")
  let x : OpenTally.Input := ⟨[⟨s,sb⟩],[],[⟨o,ob⟩],note⟩
  let view ← expect (OpenTally.checkClosed (← digest pin) (← digest code) history x)
  unless view.tally.plan.isEmpty && view.tally.anchored.log.checkpoint.size == 11 &&
      view.tally.reports.map (·.signed.body.totals.val) == [[0,0]] do
    throw (IO.userError "zero turnout must not create a mix unit")
  refuse (OpenTally.verify view.closed.verified {x with counts := [⟨wrong,wb⟩], note := badNote})
    "tally.totals"

def main : IO Unit := do
  empty
  election false
  election true
  IO.println "Both counts agree for zero turnout and replacement voting. Refused a signed false count and a valid shuffle over a superseded ballot."
