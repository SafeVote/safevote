import SafeVote.Box.Stream
import SafeVote.Cbor.Tool
import SafeVote.Log.Command
import SafeVote.Format2.HeaderCommand

open SafeVote.Wire

/-- Read through EOF, or stop as soon as the request exceeds the byte budget. -/
private def readRequest (s : IO.FS.Stream) : IO ByteArray := do
  let mut bytes := ByteArray.empty
  repeat
    let chunk ← s.read (min 65536 (maxBytes + 1 - bytes.size)).toUSize
    bytes := bytes ++ chunk
    if chunk.isEmpty || bytes.size > maxBytes then return bytes
  return bytes

def main (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  if let "cbor" :: rest := args then return ← SafeVote.Cbor.command input rest
  if args == ["ballot-header"] then
    return ← SafeVote.Format2.HeaderCommand.serve input (← IO.getStdout)
  if args == ["log"] then return ← SafeVote.Log.Command.serve input (← IO.getStdout)
  let result ← match args with
    | [] => do pure (evaluate (← readRequest input))
    | [mode,pin] => SafeVote.Box.stream input mode pin none
    | ["recount",pin,receipt] => SafeVote.Box.stream input "recount" pin (some receipt)
    | _ => pure (.error "invalid-arguments")
  (← IO.getStdout).putStrLn (render result)
  return if result.isOk then 0 else 1
