import CurveRows.Base
import SafeVote.Format2.IntakeReply

namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

/-- Exercise the production reader and signature check at the supplied code/key.
    A complete election additionally establishes the key through IntakeReply.trust. -/
private def checkReply (c : Context) (election : Digest) (kind : IntakeReply.Kind)
    (subject raw : Bytes) : Check IntakeReply.Statement := do
  let (s, sig) ← IntakeReply.read kind raw
  require (s.subject.val == subject) "row.id"
  let _ ← IntakeReply.checkSignature election c.auth.intake.key.pub kind s sig
  return s

def intake (c : Context) : IO Unit := do
  for kind in [IntakeReply.Kind.received, .refusal] do
    let [subject, raw] ← c.get kind.token | throw (IO.userError "missing intake fields")
    let .ok statement := checkReply c c.code kind subject raw
      | throw (IO.userError "intake reply refused")
    match statement with
    | .received _ time deadline =>
      unless kind.token == "received" && time == 100 && deadline == 125 do
        throw (IO.userError "unexpected received promise")
    | .refusal _ code location detail time =>
      unless kind.token == "refusal" && code.val == "intake.closed" && location.val == "window" &&
          detail.map Subtype.val == some "voting closed" && time == 126 do
        throw (IO.userError "unexpected intake refusal")
    refused (checkReply c c.other kind subject raw) "row.signature"
    let last := raw.size - 1
    refused (checkReply c c.code kind subject (raw.set! last (raw[last]! ^^^ 1))) "row.signature"

end CurveRows
