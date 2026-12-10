import SafeVote.Box.Stream
import SafeVote.Cbor.Tool
import SafeVote.Log.Command
import SafeVote.Format2.HeaderCommand
import SafeVote.Format2.Recorded

open SafeVote.Wire

/-- Read through EOF, or stop as soon as the request exceeds the byte budget. -/
private def readRequest (s : IO.FS.Stream) (limit := maxBytes) : IO ByteArray := do
  let mut bytes := ByteArray.empty
  repeat
    let chunk ← s.read (min 65536 (limit + 1 - bytes.size)).toUSize
    bytes := bytes ++ chunk
    if chunk.isEmpty || bytes.size > limit then return bytes
  return bytes

private def digest (hex : String) : Option ByteArray := do
  guard (hex.utf8ByteSize == 64)
  let b ← Hash.Sha256.Hex.decode? hex
  guard (b.size == 32)
  return b

private def recorded (input : IO.FS.Stream) (args : List String) (compareViews : Bool) : IO UInt32 := do
  let some (mode, definitionPin, electionCode) := (do
    let [name,d,e] := args | none
    let mode ← match name with
      | "test" => some (0 : UInt32)
      | "live" => some 1
      | _ => none
    return (mode, ← digest d, ← digest e) : Option (UInt32 × ByteArray × ByteArray))
    | IO.println "refuse invalid-arguments"; return 1
  let budget := SafeVote.Format2.Recorded.maxBytes
  let evidence ← readRequest input (if compareViews then 4 + 2 * budget else budget)
  let result := if compareViews then SafeVote.Format2.Recorded.extension mode definitionPin electionCode evidence
    else SafeVote.Format2.Recorded.check mode (definitionPin ++ electionCode ++ evidence)
  match result with
  | .ok message => IO.println message; return 0
  | .error reason => IO.println ("refuse " ++ reason); return 1

def main (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  if let "verify-recorded" :: rest := args then return ← recorded input rest false
  if let "verify-extension" :: rest := args then return ← recorded input rest true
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
