import WireVectors.Check
import SafeVote.Format2.FileExport
import SafeVote.Format2.AdmissionWire

namespace WireVectors.Rows
open SafeVote SafeVote.Format2 SafeVote.Profile

private def line (lines : Array String) (i : Nat) : IO Bytes := do
  let some s := lines[i]? | throw (IO.userError "missing vector field")
  let some b := SafeVote.Log.readBase64 s.toUTF8 | throw (IO.userError "expected base64")
  return b

private def get {α : Type} : Check α → IO α
  | .ok a => pure a
  | .error e => throw (IO.userError e)

/-- Compare the original signed count with a wrong signer and independent
    edits of the compact row. None of the edits changes the count body. -/
private def counts : IO Unit := do
  let data ← IO.FS.lines "tests/fixtures/tally.txt"
  let pin ← get (DefinitionReport.digest (← line data 1))
  let code ← get (DefinitionReport.digest (← line data 2))
  let d ← get (SafeVote.Format2.Definition.read
    {SafeVote.Format2.Definition.profileCaps with roll := 3} .test pin (← line data 0))
  let verify := CountRow.verify d.election.authorities 1 code
  let read := LogEntry.decode ⟨16, SafeVote.Log.maxEntryBytes⟩
  let row ← get (read (← line data 103))
  let body ← line data 104
  let _ ← accept "count-row.signed" (verify row body)
  refuse "count-row.unknown-version" "row.unknown-critical" (verify {row with version := 2} body)
  refuse "count-row.digest" "row.body-digest" (verify {row with bodyDigest := code} body)
  refuse "count-row.statement" "row.id" (verify {row with id := code} body)
  refuse "count-row.path" "row.public"
    (verify {row with publicFields := [.text "city", .text "open"]} body)
  refuse "count-row.signer" "row.signature"
    (verify (← get (read (← line data 118))) (← line data 119))

private def attachments : IO Unit := do
  let data ← IO.FS.lines "tests/fixtures/webauthn-witnessed.txt"
  let s ← get (AdmissionWire.read (← line data 10))
  let some last := s.rows.getLast?
    | throw (IO.userError "missing amendment")
  let rows := s.rows.dropLast
  let [_] ← accept "projection.complete" (RollPrefix.project s.rows)
    | throw (IO.userError "expected one replacement")
  refuse "projection.unattached" "row.missing"
    (RollPrefix.project (rows ++ [{last with replacement := none}]))
  refuse "projection.repeated" "row.duplicate" (RollPrefix.project (s.rows ++ [last]))

private def frame (b : Bytes) := fixed 4 b.size ++ b

private def exports : IO Unit := do
  let data ← IO.FS.readBinFile "tests/fixtures/results-export.bin"
  let pin := data.extract 0 32
  let code := data.extract 32 64
  let packet := data.extract 64 data.size
  let verify := fun generated => FileExport.run .results .detached generated 0 pin code
  let time := "2026-01-02T12:00:00Z"
  let _ ← accept "export.signed" (verify time packet)
  -- One second changes the bytes reproduced by the verifier, with all
  -- signatures and the entire original evidence packet held fixed.
  refuse "export.timestamp" "export.mismatch" (verify "2026-01-02T12:00:01Z" packet)
  let read : PacketReader.Reader (Bytes × Bytes × Bytes) := do
    let field := PacketReader.frame packet.size false
    return (← field, ← field, ← field)
  let ((record, entry, body), _) ← get (read.run {input := packet})
  let e ← get (LogEntry.decode ⟨16, SafeVote.Log.maxEntryBytes⟩ entry)
  -- The last byte belongs to the sole canvass signature. Rebind the body
  -- digest so that verification reaches the signature check.
  let bad := body.set! (body.size - 1) (body[body.size - 1]! ^^^ 1)
  let changed := LogEntry.codec.encode {e with bodyDigest := ContestProof.digest bad}
  refuse "export.canvass" "export.signature"
    (verify time (frame record ++ frame changed ++ frame bad))

def run : IO Unit := do
  counts
  attachments
  exports

end WireVectors.Rows
