import SafeVote.Format2.MixExport

/-! One witnessed history through the signed sum, file-backed shuffles,
guardian openings, individual ballot reports, and open count. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩ else throw (IO.userError "expected a 32-byte pin")

private def refuse {α : Type} (why : String) (result : Check α) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {why}, got acceptance")
  | .error e => unless e == why do throw (IO.userError s!"expected {why}, got {e}")

private def stage (entry body a b proof : Bytes) : MixReplay.Attachment :=
  ⟨⟨entry,body⟩, #[a,b], #[⟨0,proof⟩]⟩

private def checkExport {pin code : Digest} {x : MixReports.Input} (view : MixReports.View pin code x)
    (fields : List Bytes) : IO Unit := do
  let [file,entry,body,placement,alternate,alternateBody,fork,wrongSigner,wrongBody] := fields
    | throw (IO.userError "expected nine events export fields")
  unless (← IO.ofExcept (MixExport.render view)) == file do throw (IO.userError "different events file")
  let check := MixExport.verify view
  let verified ← IO.ofExcept (check file entry body placement)
  unless verified.located.evidence.index == 21 && verified.located.verified.checkpoint.size == 22 do
    throw (IO.userError "unexpected events export placement")
  refuse "export.mismatch" (check (file.extract 0 (file.size-1)) entry body placement)
  refuse "export.mismatch" (check file alternate alternateBody placement)
  refuse "export.signature" (check file wrongSigner wrongBody placement)
  refuse "log.consistency" (check file entry body fork)

def main (args : List String) : IO Unit := do
  let data ← match args with
    | [] => IO.Process.run {cmd := "node", args := #["tests/generate-views.ts","--open-unit-write-in","mix-reports"]}
    | [file] => IO.FS.readFile file
    | _ => throw (IO.userError "expected an optional fixture file")
  let fields ← (data.trimAscii.toString.splitOn "\n").mapM fun line => do
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid fixture base64")
    pure raw
  let (inputs, exports) := fields.splitAt 37
  let (chain, reports) := inputs.splitAt 23
  let [pin,code,history,note,unit,m0,b0,a0,a1,p0,m1,b1,a2,a3,p1,o0,s0,r0,r1,o1,s1,r2,r3] := chain | throw (IO.userError "missing mix stages")
  let [sumEntry,sumBody,ballot0,body0,ballot1,body1,count,body,stale,staleBody,staleNote,
      badTotal,badBody,badNote] := reports | throw (IO.userError "missing signed report evidence")
  let x : MixReports.Input := ⟨[⟨sumEntry,sumBody⟩], [stage m0 b0 a0 a1 p0, stage m1 b1 a2 a3 p1],
    [⟨o0,s0,#[r0,r1]⟩, ⟨o1,s1,#[r2,r3]⟩], #[⟨ballot0,body0⟩,⟨ballot1,body1⟩], [⟨count,body⟩], note⟩
  let view ← IO.ofExcept (MixReports.checkClosed (← digest pin) (← digest code) history x)
  let ok := view.tally
  let [report] := ok.counts | throw (IO.userError "expected one signed open count")
  let [sum] := ok.sums.results | throw (IO.userError "expected one signed sum count")
  let reported := report.signed.body
  unless view.closed.verified.admitted.view.witnessed.log.checkpoint.size == 13 &&
      ok.anchored.log.checkpoint.size == 21 && ok.unit.unit.id.val == unit &&
      ok.unit.opened.bodies.size == 2 && ok.unit.opened.tables.length == 2 &&
      sum.contest.val == "city" && reported.contestId == sum.contest &&
      reported.totals.val == [1,0,1] &&
      reported.writeIns.val.map (fun (name,votes) => (name.val,votes)) == [("A",1)] do
    throw (IO.userError "unexpected witnessed election or certified totals")
  let run := fun evidence => MixReports.verify view.closed evidence
  -- Both controls are signed and covered by their own final checkpoint.
  refuse "log.fingerprint" (run {x with counts := [⟨stale,staleBody⟩], note := staleNote})
  refuse "tally.totals" (run {x with counts := [⟨badTotal,badBody⟩], note := badNote})
  refuse "log.root" (run {x with counts := []})
  checkExport view exports
  IO.println "Signed sum and open counts agreed on [1,0,1] and A. The events export matched and extended the count checkpoint."
