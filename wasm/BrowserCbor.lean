import SafeVote.Cbor.Tool
import SafeVote.Log.Command

/- Only the disposable vector reactor imports the command-line decoders. -/
@[export sv_cbor_line]
def browserCborLine (input : ByteArray) : String :=
  match String.fromUTF8? input with
  | some line => SafeVote.Cbor.replyLine line
  | none => "fault invalid-line"

/- The native log reader includes the final LF in its line-size check. -/
@[export sv_log_line]
def browserLogLine (input : ByteArray) : String :=
  match String.fromUTF8? input with
  | some line => SafeVote.Log.Command.reply line
  | none => "{\"error\":\"invalid-wire\",\"ok\":false}"
