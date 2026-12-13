import SafeVote.Format2.MixPacket

open SafeVote SafeVote.Profile SafeVote.Format2

private def pinFrom (path : System.FilePath) : IO Digest := do
  let hex := (← IO.FS.readFile path).trimAscii.toString
  let some b := Hash.Sha256.Hex.decode? hex | throw (IO.userError "invalid fixture hex")
  if h : b.size = 32 then return ⟨b,h⟩ else throw (IO.userError "invalid fixture pin")

private def refuse {α} (reason : String) (result : Check α) : IO Unit := do
  match result with
  | .error e => unless e == reason do throw (IO.userError s!"expected {reason}, got {e}")
  | .ok _ => throw (IO.userError s!"expected {reason}, got acceptance")

private def header (sums stages openings ballots counts : Nat) : Bytes :=
  [sums,stages,openings,ballots,counts].foldl (fun b n => b ++ fixed 4 n) "SVU2".toUTF8

def main (args : List String) : IO Unit := do
  let [path] := args | throw (IO.userError "expected the directory written by tests/mix-packet.ts")
  let dir := System.FilePath.mk path
  let pin ← pinFrom (dir / "pin.hex")
  let code ← pinFrom (dir / "code.hex")
  let file ← IO.FS.readBinFile (dir / "record.svu2")
  let events ← IO.FS.readBinFile (dir / "events.json")
  let run := MixPacket.read pin code
  let checked ← IO.ofExcept (run file)
  unless checked.packet.events == events && checked.view.tally.anchored.log.checkpoint.size == 21 &&
      checked.exported.located.evidence.index == 21 && checked.exported.located.verified.checkpoint.size == 22 do
    throw (IO.userError "wrong events file or checkpoint")
  -- These failures are all decided before any cryptographic replay.
  refuse "invalid-wire" (run (file.set! 3 0x31))
  refuse "invalid-wire" (run (file.extract 0 (file.size - 1)))
  refuse "invalid-wire" (run (file.push 0))
  refuse "limits.exceeded" (run (header 255 1 1 0 0))
  refuse "limits.exceeded" (run (header 0 65 0 0 0))
  refuse "limits.exceeded" (run (header 0 0 0 0 0 ++ fixed 4 (TallyWire.maxBytes + 1)))
  -- The first signed row has consumed one byte of the 64 MiB shared budget.
  -- Its full-allowance body is refused even before looking for its bytes.
  let emptyFrames := fixed 8 0
  let oneEntry := fixed 4 1 ++ fixed 1 0
  refuse "limits.exceeded" (run (header 1 0 0 0 0 ++ emptyFrames ++ oneEntry ++ fixed 4 CountRow.maxBytes))
  let emptyStage := header 0 1 0 0 0 ++ emptyFrames ++ emptyFrames
  refuse "limits.exceeded" (run (emptyStage ++ fixed 4 65))
  refuse "limits.exceeded" (run (emptyStage ++ fixed 4 0 ++ fixed 4 100))
  refuse "limits.exceeded" (run (emptyStage ++ fixed 4 0 ++ fixed 4 1 ++ fixed 4 (ShuffleTransport.chunkBytes+1)))
  refuse "row.body-digest" (MixPacket.read code code file)
  -- Locate the first detached proof using its original frames. Changing a
  -- payload byte preserves framing and the signed stage header.
  let p := checked.packet
  let _ ← IO.ofExcept (MixExport.verifyNext checked.view.closed checked.view.tally.anchored
    p.events p.entry p.body p.placement)
  let e ← IO.ofExcept (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ p.entry)
  let earlier := LogEntry.codec.encode {e with critical := !e.critical}
  refuse "row.duplicate" (MixExport.checkFresh [earlier] p.entry)
  let [sum] := p.tally.sums | throw (IO.userError "unexpected sum shape")
  let first :: _ := p.tally.stages | throw (IO.userError "missing first stage")
  let #[proof] := first.proof | throw (IO.userError "expected one proof chunk")
  let framed := fun (b : Bytes) => 4 + b.size
  let offset := 24 + framed p.history + framed p.tally.note + framed sum.raw + framed sum.body +
    framed first.header.raw + framed first.header.body + 4 +
    (first.outputs.toList.map framed).sum + 4 + 4
  unless file.extract offset (offset + proof.bytes.size) == proof.bytes do
    throw (IO.userError "first proof framing differs")
  let last := offset + proof.bytes.size - 1
  refuse "row.body-digest" (run (file.set! last (file[last]! ^^^ 1)))
  IO.println "SVU2 replayed both count paths and the witnessed events file. Bounds, EOF, wrong pin and changed proof were refused."
