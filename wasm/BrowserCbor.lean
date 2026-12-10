import SafeVote.Cbor.Tool

/- Only the disposable vector reactor imports the command-line decoder. -/
@[export sv_cbor_line]
def browserCborLine (input : ByteArray) : String :=
  match String.fromUTF8? input with
  | some line => SafeVote.Cbor.replyLine line
  | none => "fault invalid-line"
