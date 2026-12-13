import SafeVote.Format2.MixWitness

/-! Witness two file-backed shuffles from counted ballots, then check both
guardians' proofs and open every cell of the authenticated final matrix. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩ else throw (IO.userError "expected a 32-byte pin")

private def refuse {α : Type} (why : String) (result : Check α) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {why}, got acceptance")
  | .error e => unless e == why do throw (IO.userError s!"expected {why}, got {e}")

private def stage (entry body a b proof : Bytes) : MixReplay.Attachment :=
  ⟨⟨entry,body⟩, #[a,b], #[⟨0,proof⟩]⟩

def main (args : List String) : IO Unit := do
  let data ← match args with
    | [] => IO.Process.run {cmd := "node", args := #["tests/generate-views.ts","--open-unit-write-in","mix-file"]}
    | [file] => IO.FS.readFile file
    | _ => throw (IO.userError "expected an optional fixture file")
  let fields ← (data.trimAscii.toString.splitOn "\n").mapM fun line => do
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid fixture base64")
    pure raw
  let [p,c,closed,note,unit,m0,b0,a0,a1,p0,m1,b1,a2,a3,p1,
      o0,s0,r0,r1,o1,s1,r2,r3,wrongOrder] := fields | throw (IO.userError "bad mix witness fixture")
  let (first,last) := (stage m0 b0 a0 a1 p0, stage m1 b1 a2 a3 p1)
  let left : OpenRow.Attachment := ⟨o0,s0,#[r0,r1]⟩
  let right : OpenRow.Attachment := ⟨o1,s1,#[r2,r3]⟩
  let x : MixWitness.Input := ⟨[first,last],[left,right],note⟩
  let view ← IO.ofExcept (MixWitness.checkClosed (← digest p) (← digest c) closed x)
  let ok := view.witnessed
  let lastEntry ← IO.ofExcept (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ m1)
  unless view.closed.verified.admitted.view.witnessed.log.checkpoint.size == 13 &&
      ok.anchored.log.checkpoint.size == 17 && ok.final.final == lastEntry.id &&
      ok.unit.id.val == unit && ok.final.unit == ok.unit.id &&
      ok.unit.trackers.length == 2 && ok.tables.length == 2 do
    throw (IO.userError "unexpected canvass, witnessed suffix, unit, final stage or guardian quorum")
  let [contest] := ok.unit.contests | throw (IO.userError "expected one contest")
  let some layout := contest.writeIns | throw (IO.userError "expected an open write-in slot")
  unless contest.shape.id.val == "city" && contest.shape.columns == 3 && layout.slots == 1 &&
      layout.width == 1 do throw (IO.userError "unexpected contest layout")
  let values := ok.cells.map (·.map fun (mask,beta) => WriteInOpening.word mask beta)
  let #[#[some 1,some 0,some 0,some east],#[some 0,some 0,some 1,some west]] := values
    | throw (IO.userError "unexpected decrypted mark or write-in cells")
  unless WriteInChunks.decodeName layout.maxBytes [some east.toUInt16] == some "" &&
      WriteInChunks.decodeName layout.maxBytes [some west.toUInt16] == some "A" do
    throw (IO.userError "wrong opened write-in")
  let run := fun evidence => MixWitness.verify view.closed evidence
  refuse "proof.share" (MixWitness.openCells (← digest c) ok.unit.id
    view.closed.verified.admitted.result.keys ok.final ok.tables)
  refuse "log.root" (run {x with note := wrongOrder})
  refuse "log.root" (run {x with stages := [last,first]})
  refuse "row.body-digest" (run {x with stages := [first,{last with outputs := #[a3,a2]}]})
  refuse "row.body-digest" (run {x with openings := [left,{right with chunks := #[r3,r2]}]})
  IO.println "Two counted ballots, two witnessed file-backed shuffle stages, and every guardian opening passed."
