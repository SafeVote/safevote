import SafeVote.Format2.MixPacket
import SafeVote.Format2.CountyRanges

open SafeVote SafeVote.Profile SafeVote.Format2

private def readPin (path : System.FilePath) : IO Digest := do
  let text ← IO.FS.readFile path
  let some bytes := Hash.Sha256.Hex.decode? text.trimAscii.toString
    | throw (IO.userError "expected a hexadecimal pin")
  if h : bytes.size = 32 then return ⟨bytes, h⟩ else throw (IO.userError "expected a 32-byte pin")

private def refuse {α} (expected : String) (result : Check α) : IO Unit :=
  match result with
  | .ok _ => throw (IO.userError s!"expected {expected}, got acceptance")
  | .error actual => unless actual == expected do throw (IO.userError s!"expected {expected}, got {actual}")

/-- Locate the first detached proof by the lengths of the original wire frames.
    Change one payload byte, retaining its signed header and all frame lengths. -/
private def alterProof (file : Bytes) (p : MixPacket.Packet) : IO Bytes := do
  let first :: _ := p.tally.stages | throw (IO.userError "expected a mix stage")
  let some proof := first.proof[0]? | throw (IO.userError "expected a proof chunk")
  let framed := fun (b : Bytes) => 4 + b.size
  let sums := (p.tally.sums.map (fun r => framed r.raw + framed r.body)).sum
  let start := 24 + framed p.history + framed p.tally.note + sums +
    framed first.header.raw + framed first.header.body + 4 +
    (first.outputs.toList.map framed).sum + 4 + 4
  unless proof.bytes.size > 0 && file.extract start (start + proof.bytes.size) == proof.bytes do
    throw (IO.userError "first proof frame differs from the parsed packet")
  let last := start + proof.bytes.size - 1
  return file.set! last (file[last]! ^^^ 1)

def main (args : List String) : IO Unit := do
  let (directory, count, aligned) ← match args with
    | [dir, count] => pure (dir, count, false)
    | [dir, "65", "--aligned"] => pure (dir, "65", true)
    | _ => throw (IO.userError "expected DIR 2, DIR 65 or DIR 65 --aligned")
  let some n := count.toNat? | throw (IO.userError "invalid voter count")
  unless n == 2 || n == 65 do throw (IO.userError "expected 2 or 65 voters")
  let ranges ← if aligned then do
      let plan ← IO.ofExcept (CountyRanges.plan n 16)
      unless plan.map (fun r => (r.start, r.length)) == [(0,16),(16,16),(32,16),(48,16),(64,1)] do
        throw (IO.userError "unexpected county ranges")
      pure (plan.map CountyRanges.Range.length)
    else pure [1, n-1]
  let dir := System.FilePath.mk directory
  let pin ← readPin (dir / "pin.hex")
  let code ← readPin (dir / "code.hex")
  let file ← IO.FS.readBinFile (dir / "record.svu2")
  let events ← IO.FS.readBinFile (dir / "events.json")
  let run := MixPacket.readCounty pin code
  let checked ← IO.ofExcept (run file)
  let closed := checked.view.closed.verified
  let tally := checked.view.tally
  let opened := tally.unit.opened
  unless closed.admitted.roster.head.size.toNat == n && closed.record.ballots.length == n &&
      closed.counted.length == n && tally.unit.unit.trackers.length == n &&
      opened.tables.length == 2 && ranges.sum == n &&
      tally.unit.final.chunks.toList.map Array.size == ranges &&
      opened.tables.all (fun t => t.chunks.toList.map Array.size == ranges) &&
      opened.bodies.toList.map (fun b => b.ballots.val.length) == ranges &&
      opened.bodies.toList.map (fun b => b.chunk.toNat) == List.range ranges.length do
    throw (IO.userError "turnout, selected ballots, guardian openings or reported ballots differ")
  let [sum] := tally.sums.results | throw (IO.userError "expected one sum count")
  let [(group, totals)] := sum.groups | throw (IO.userError "expected one sum group")
  let [report] := tally.counts | throw (IO.userError "expected one open count")
  let body := report.signed.body
  let expected := [n-1, 0, 0, 1]
  unless sum.contest.val == "city" && body.contestId == sum.contest && group.ballots == n &&
      totals == expected && body.totals.val.map UInt64.toNat == expected &&
      body.writeIns.val.map (fun (name,votes) => (name.val,votes)) == [("A",1)] do
    throw (IO.userError "signed sum, open totals or write-in votes differ")
  let input := checked.packet.tally
  let placement := n + 15 + ranges.length
  unless closed.admitted.view.witnessed.log.checkpoint.size == n+9 &&
      input.stages.length == 2 && input.stages.all (fun s => s.outputs.size == ranges.length) &&
      tally.anchored.log.checkpoint.size == placement &&
      checked.exported.located.evidence.index.toNat == placement &&
      checked.exported.located.verified.checkpoint.size == placement+1 &&
      checked.packet.events == events do
    throw (IO.userError "events file or its witnessed placement differs")
  refuse "invalid-wire" (run (file.extract 0 (file.size - 1)))
  unless pin != code do throw (IO.userError "fixture needs distinct pins for the wrong-election control")
  refuse "lock.code" (MixPacket.readCounty pin pin file)
  refuse "row.body-digest" (run (← alterProof file checked.packet))
  if n == 65 then refuse "limits.exceeded" (MixPacket.read pin code file)
  if aligned then
    let first :: later := input.stages | throw (IO.userError "missing first mix stage")
    let a :: b :: rest := first.outputs.toList | throw (IO.userError "missing output ranges")
    let swapped := { first with outputs := (b :: a :: rest).toArray }
    refuse "row.body-digest" (MixReports.verify checked.view.closed {input with stages := swapped :: later})
    let some firstReport := input.ballots[0]? | throw (IO.userError "missing first ballot report")
    refuse "tally.input" (BallotsRow.verifyChunk checked.view.closed.definition.election.authorities
      code tally.unit.final 1 firstReport)
  IO.println s!"Verified {n} county ballots, both counts, the write-in and the witnessed events export."
