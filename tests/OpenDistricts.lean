import SafeVote.Format2.OpenedBallots

/-! End-to-end district fixtures share a signed two-contest election. The
    shorter East style has no library ballot. At minimum group size two its
    row is padded when combined with the West style. -/
open SafeVote SafeVote.Profile SafeVote.Format2

/-- An unsupported declaration also refuses files for a zero-turnout election.
    The projection checks the definition before inspecting any report row. -/
example {pin code input} (view : OpenTally.View pin code input) {c : Definition.Contest}
    (declared : c ∈ view.closed.definition.election.contests) {layout}
    (text : c.writeIns = some layout) : OpenedBallots.project view = .error "class.unsupported" := by
  cases all : view.closed.definition.election.contests.all (fun item => item.writeIns.isNone) with
  | false => simp [OpenedBallots.project, all, require, bind, Except.bind]
  | true =>
    have absent := List.all_eq_true.mp all c declared
    simp [text] at absent

private def expect {α} : Check α → IO α
  | .ok x => pure x
  | .error why => throw (IO.userError why)

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid district pin")

private def items : Cbor.Value → IO (List Cbor.Value)
  | .array xs => pure xs
  | _ => throw (IO.userError "expected district array")

private def bytes : Cbor.Value → IO Bytes
  | .bytes b => pure b
  | _ => throw (IO.userError "expected district bytes")

private def fields (b : Bytes) : IO (List Cbor.Value) := do
  let .ok v := Cbor.decode ⟨16,16*1024*1024⟩ b | throw (IO.userError "invalid district CBOR")
  items v

private def row : Cbor.Value → IO TallyLog.Row
  | .array [.bytes e,.bytes b] => pure ⟨e,b⟩
  | _ => throw (IO.userError "expected signed row pair")

private def withChunks : Cbor.Value → IO OpenRow.Attachment
  | .array [.bytes e,.bytes b,.array cs] => do return ⟨e,b,(← cs.mapM bytes).toArray⟩
  | _ => throw (IO.userError "expected signed attachment")

private def unitInput : Cbor.Value → IO WitnessedReports.UnitInput
  | .array [.array stages,.array openings,.array ballots] => do
    let rows ← ballots.mapM row
    return ⟨← stages.mapM withChunks, ← openings.mapM withChunks,
      (rows.map (fun r => ⟨r.raw,r.body⟩)).toArray⟩
  | _ => throw (IO.userError "expected signed district unit")

private def input (sums units counts note : Bytes) : IO OpenTally.Input := do
  return ⟨← (← fields sums).mapM row, ← (← fields units).mapM unitInput,
    ← (← fields counts).mapM row, note⟩

/-- Reconstruct the expected columns from the signed, counted parts at a
    named log position, independently of the mix planner's grouping. -/
private def part {pin code} (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (id : Cbor.Token) (position : Nat) : IO MixInput.Row := do
  let some contest := closed.definition.election.contests.find? (fun c => c.shape.id == id)
    | throw (IO.userError "missing signed contest shape")
  let contributions ← expect (SumInput.collect closed.verified id)
  let some c := contributions.find? (fun x => x.ballot.position == position)
    | throw (IO.userError "missing counted part")
  let cells ← expect (SumAggregate.read contest.shape c.part)
  return cells.map fun cell => (point cell.a, point cell.b)

private def election (minimum : Nat) : IO Unit := do
  let generated ← IO.Process.run {
    cmd := "node", args := #["tests/generate-views.ts","--open-districts",toString minimum]}
  let blocks ← (generated.trimAscii.toString.splitOn "\n").mapM fun line => do
    let some b := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid district base64")
    pure b
  let [pin,code,history,sums,units,counts,note,otherUnits,otherCounts,otherNote] := blocks
    | throw (IO.userError "missing district history or signed suffix")
  let pin ← digest pin
  let code ← digest code
  let verified ← expect (OpenTally.checkClosed pin code history (← input sums units counts note))
  let plan := verified.tally.plan
  let city : Cbor.Token := .of "city"
  let library : Cbor.Token := .of "library"
  let totals := verified.tally.reports.map fun r =>
    (r.signed.body.contestId, r.signed.body.totals.val.map UInt64.toNat)
  unless totals == [(city,[1,1]),(library,[1,0])] do throw (IO.userError "wrong district totals")
  let ballots := MixInput.ordered verified.closed.verified
  let [east,west] := ballots | throw (IO.userError "expected two counted district ballots")
  unless east.position == 9 && west.position == 10 do throw (IO.userError "wrong counted positions")
  let eastCity ← part verified.closed city 9
  let westCity ← part verified.closed city 10
  let westLibrary ← part verified.closed library 10
  unless [eastCity.length,westCity.length,westLibrary.length] == [2,2,2] do
    throw (IO.userError "wrong signed part widths")
  let pad := List.replicate 2 (point 1,point 1)
  let layouts := plan.map fun p => p.shapes.map ContestShape.id
  let trackers := plan.map fun p => p.trackers.map Subtype.val
  let rows := plan.map MixInput.Prepared.initial
  let publicRows ← expect (OpenedBallots.project verified)
  let auditIds := publicRows.map (·.auditId)
  unless auditIds.length == 2 && auditIds.Nodup &&
      publicRows.all (fun r => r.merged == (minimum == 2)) do
    throw (IO.userError "wrong public audit IDs or merged flag")
  if minimum == 1 then
    unless layouts == [[city],[city,library]] && trackers == [[east.tracker],[west.tracker]] &&
        rows == [[eastCity],[westCity ++ westLibrary]] do
      throw (IO.userError "wrong separate unit order, trackers or source columns")
    let pages ← expect (OpenedBallots.forPrint verified)
    let marks := pages.map fun page => (page.style, page.contests.map fun c =>
      (c.id, c.options.map fun o => (o.id, o.mark)))
    unless pages.map (·.auditId) == auditIds && marks == [
        ("east", [("city", [("yes",1),("no",0)])]),
        ("west", [("library", [("yes",1),("no",0)]), ("city", [("no",1),("yes",0)])])] do
      throw (IO.userError "paper lost its audit ID, signed display order or mark")
  else
    unless layouts == [[city,library]] && trackers == [[east.tracker,west.tracker]] &&
        rows == [[eastCity ++ pad,westCity ++ westLibrary]] do
      throw (IO.userError "wrong merged order, source columns or library padding")
    let .error "class.unsupported" := OpenedBallots.forPrint verified
      | throw (IO.userError "merged rows cannot identify a paper ballot style")
  let altered ← input sums otherUnits otherCounts otherNote
  match OpenTally.checkClosed pin code history altered with
  | .ok _ => throw (IO.userError "accepted displaced or missing unit")
  | .error why => unless why == "tally.unit" do throw (IO.userError s!"expected tally.unit, got {why}")

def main : IO Unit := do
  election 1
  election 2
  IO.println "Checked signed distinct and merged district units, source columns, padding, counts and placement."
