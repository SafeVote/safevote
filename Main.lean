import SafeVote.Box.Tabulate
import SafeVote.Box.Seal
import SafeVote.Cbor.Tool
import SafeVote.Log.Command
import SafeVote.Format2.HeaderCommand
import SafeVote.Format2.Command

open SafeVote.Wire

private def readRequest (input : IO.FS.Stream) : IO ByteArray :=
  SafeVote.Format2.Command.readRequest input maxBytes

/-- Local ballot operations are opt-in. Only the bounded stdin envelope carries
    the operation, voter, marks and randomness. The ordinary verifier does not
    dispatch private requests. Use the same checks as the in-memory bindings. -/
private def privateBox (bytes : ByteArray) : SafeVote.Wire.Decode Lean.Json := do
  let .arr #[.str "safevote-1", .str op, _, _] ← SafeVote.Box.parse bytes | throw "invalid-wire"
  match op with
  | "box-seal" => SafeVote.Box.Seal.request bytes
  | "box-check-body" => SafeVote.Box.Seal.checkBodyRequest bytes
  | "box-challenge" => SafeVote.Box.Seal.challengeRequest bytes
  | _ => throw "invalid-wire"

private def reference (input : IO.FS.Stream) (args : List String) : IO UInt32 := do
  if let "cbor" :: rest := args then return ← SafeVote.Cbor.command input rest
  if args == ["ballot-header"] then
    return ← SafeVote.Format2.HeaderCommand.serve input (← IO.getStdout)
  if args == ["log"] then return ← SafeVote.Log.Command.serve input (← IO.getStdout)
  let result ← match args with
    | [] => do pure (evaluate (← readRequest input))
    | ["tabulate"] => do pure (SafeVote.Box.tabulateRequest (← readRequest input))
    | ["private-box"] => do pure (privateBox (← readRequest input))
    | "private-box" :: _ => pure (.error "invalid-arguments")
    | [mode,pin] => SafeVote.Box.stream input mode pin
    | _ => pure (.error "invalid-arguments")
  (← IO.getStdout).putStrLn (render result)
  return if result.isOk then 0 else 1

def main (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  SafeVote.Format2.Command.run input args (reference input args)
