import CurveRows.Base
import SafeVote.Format2.FileExport

namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

/-- Both record signatures are the trailing bytes of the last quorum member.
    Rebind the changed body's digest so the verifier reaches the signature. -/
private def damage (entry : LogEntry) (body : Bytes) : LogEntry × Bytes :=
  let i := body.size - 1
  let raw := body.set! i (body[i]! ^^^ 1)
  ({entry with bodyDigest := ⟨sha raw, Log.sha_size raw⟩}, raw)

def results (c : Context) : IO Unit := do
  let (closeEntry, closeBody) ← c.row "close-row"
  let check := fun code => Close.verify c.auth 1 code "canvass" [] closeEntry closeBody
  let .ok closed := check c.code | throw (IO.userError "honest canvass close refused")
  refused (check c.other) "row.id"
  let closeId := ContestProof.digest (Close.signingInput 1 c.other closed.body)
  refused (Close.verify c.auth 1 c.other "canvass" [] {closeEntry with id := closeId} closeBody)
    "close.quorum"
  let (entry, raw) := damage closeEntry closeBody
  refused (Close.verify c.auth 1 c.code "canvass" [] entry raw) "close.quorum"

  let (exportEntry, exportBody) ← c.row "export-row"
  let [file] ← c.get "export-file" | throw (IO.userError "missing export file")
  let checkFile := fun code file entry body =>
    FileExport.verifyRow .events c.auth code file (LogEntry.codec.encode entry) body
  let .ok () := checkFile c.code file exportEntry exportBody
    | throw (IO.userError "honest events export refused")
  refused (checkFile c.other file exportEntry exportBody) "row.id"
  let message := "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes c.other.val,.text "export-row",.uint 1,.array exportEntry.publicFields])
  let other := {exportEntry with id := ContestProof.digest message}
  refused (checkFile c.other file other exportBody) "export.signature"
  refused (checkFile c.code (file.extract 0 (file.size - 1)) exportEntry exportBody) "export.mismatch"
  let (entry, raw) := damage exportEntry exportBody
  refused (checkFile c.code file entry raw) "export.signature"

end CurveRows
