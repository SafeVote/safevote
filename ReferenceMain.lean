import SafeVote.Box.Tabulate
import SafeVote.Box.Seal
import SafeVote.BoundedInput

open SafeVote.Wire

private def readRequest (input : IO.FS.Stream) : IO ByteArray :=
  SafeVote.readRequest input maxBytes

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
  let result ← match args with
    | [] => do pure (evaluate (← readRequest input))
    | ["tabulate"] => do pure (SafeVote.Box.tabulateRequest (← readRequest input))
    | ["private-box"] => do pure (privateBox (← readRequest input))
    | [mode,pin] =>
      if ["inspect","aggregate","recount","recount-with-receipt"].contains mode then
        SafeVote.Box.stream input mode pin
      else pure (.error "invalid-arguments")
    | _ => pure (.error "invalid-arguments")
  (← IO.getStdout).putStrLn (render result)
  return if result.isOk then 0 else 1

def main (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  reference input args
