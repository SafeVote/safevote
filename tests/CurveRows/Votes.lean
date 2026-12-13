import CurveRows.Base
import SafeVote.Format2.Decision
import SafeVote.Format2.ZeroReport

namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

private def changedSignature (raw : Bytes) : Bytes :=
  let last := raw.size - 1
  raw.set! last (raw[last]! ^^^ 1)

private def hashed (raw : Bytes) : Digest := ⟨sha raw, Log.sha_size _⟩

def votes (c : Context) : IO Unit := do
  let (e, raw) ← c.row "decision"
  let check := Decision.verify c.auth 1
  let ok ← IO.ofExcept (check c.code e raw)
  let b := ok.body
  let handle := hashed "canvass fixture handle".toUTF8
  let tracker := hashed "canvass fixture tracker".toUTF8
  unless b.handle == handle && b.tracker == some tracker && b.status.val == "accepted" &&
      b.reason.val == "reason.eligible" && b.member == 0 && Decision.codec.encode b == raw &&
      Cbor.encode (.array e.publicFields) ==
        Cbor.encode (.array [.bytes handle.val, .array [.bytes tracker.val], .text "accepted"]) do
    throw (IO.userError "wrong signed canvass decision")
  refused (check c.other e raw) "row.id"
  let otherId := hashed (Decision.signingInput 1 c.other b)
  refused (check c.other {e with id := otherId} raw) "decision.signature"
  let bad := changedSignature raw
  refused (check c.code {e with bodyDigest := hashed bad} bad) "decision.signature"

  let (z, report) ← c.row "zero-report"
  let verify := fun code => ZeroReport.verify c.auth 1 code []
  let checked ← IO.ofExcept (verify c.code z report)
  let zero := checked.body
  unless zero.size == 0 && zero.root.val == Log.mth [] &&
      zero.signatures.map Prod.fst == [0] && ZeroReport.codec.encode zero == report &&
      Cbor.encode (.array z.publicFields) == Cbor.encode (.array [.uint 0]) do
    throw (IO.userError "wrong signed zero-report prefix or canvass signer")
  refused (verify c.other z report) "row.id"
  let otherReportId := hashed (ZeroReport.signingInput 1 c.other zero)
  refused (verify c.other {z with id := otherReportId} report) "row.signature"
  let badReport := changedSignature report
  refused (verify c.code {z with bodyDigest := hashed badReport} badReport) "row.signature"

end CurveRows
