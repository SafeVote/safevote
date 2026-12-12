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
  let rendered ← accept "export.signed" (verify time packet)
  -- One second changes the bytes reproduced by the verifier, with all
  -- signatures and the entire original evidence packet held fixed.
  refuse "export.timestamp" "export.mismatch" (verify "2026-01-02T12:00:01Z" packet)
  let read : PacketReader.Reader (Bytes × Bytes × Bytes) := do
    let field := PacketReader.frame packet.size false
    return (← field, ← field, ← field)
  let ((record, entry, body), _) ← get (read.run {input := packet})
  let e ← get (LogEntry.decode ⟨16, SafeVote.Log.maxEntryBytes⟩ entry)
  -- Zero-based, half-open payload spans in the retained detached packet file.
  -- The public projection commits to the bytes of the reproduced ERR JSON and its final LF.
  let hex := Hash.Sha256.Hex.encode
  let bodyHash := "3f6b18e1e95803e5a7d9fe7d04c91431f298d631645cf72d0959362b91d00b72"
  let statementId := "b4cf563c94d69f62a7c237df474dc1b7ddf9c7d10303d2caec87e6880fafca90"
  let fileHash := sha (rendered.toUTF8.push 10)
  let projection := [Cbor.Value.text "results", .bytes fileHash]
  let statement := "sv2/id".toUTF8.push 0 ++
    Cbor.encode (.array [.bytes code, .text "export-row", .uint 1, .array projection])
  unless data.size == 232830 && entry == data.extract 213023 213148 &&
      body == data.extract 213152 232830 && LogEntry.codec.encode e == entry &&
      hex (sha entry) == "c015dca2e9b25f4b40f6f66891217bfc2216e5f618b7bbe87b60b46e7eaa9a29" &&
      hex (sha body) == bodyHash && hex e.bodyDigest.val == bodyHash &&
      hex (sha statement) == statementId && hex e.id.val == statementId &&
      hex fileHash == "03678b853512b512a8fb010dd163d531507b87ace3155c36427939f642b8d955" &&
      Cbor.encode (.array e.publicFields) == Cbor.encode (.array projection) do
    throw (IO.userError "retained export-row encoding, statement or results projection changed")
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
