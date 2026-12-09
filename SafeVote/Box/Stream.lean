import SafeVote.Wire
import SafeVote.Box.Recount

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire

private def parse (bytes : Bytes) : Check Json := do
  lexicalCheck bytes
  let some input := String.fromUTF8? bytes | throw "invalid-wire"
  let j ← (Json.parse input).mapError (fun _ => "invalid-wire")
  require (input == j.compress) "noncanonical-record"
  return j

private def consume (pin : Bytes) (wanted : Option Json) (s : Option Recount) (line : Bytes) :
    Check Recount := do
  let j ← parse line
  match s with
  | none => return { board := ← beginBoard pin wanted j }
  | some x => step x j

/-- One bounded line per record. EOF must immediately follow a complete line
    in the requested stage. No partial results are returned on parse failure. -/
def stream (input : IO.FS.Stream) (mode expected : String) (receipt : Option String) :
    IO (Check Json) := do
  let .ok pin := hex32 (.str expected) | return .error "invalid-pin"
  -- The private receipt is a separate, bounded first line. It never enters
  -- the public board or its hash chain, or the host's process arguments.
  let mut needsReceipt := mode == "recount-with-receipt"
  if needsReceipt && receipt.isSome then return .error "invalid-arguments"
  let .ok initial := receipt.mapM (fun s => parse s.toUTF8) | return .error "invalid-receipt"
  let mut wanted := initial
  let mut state := none
  let mut line := ByteArray.empty
  repeat
    let chunk ← input.read 65536
    if chunk.isEmpty then break
    for byte in chunk do
      if byte == 10 then
        if needsReceipt then
          let .ok ticket := parse line | return .error "invalid-receipt"
          wanted := some ticket
          needsReceipt := false
        else
          match consume pin wanted state line with
          | .error err => return .error err
          | .ok s => state := some s
        line := ByteArray.empty
      else
        if line.size ≥ maxBytes then return .error "request-limit"
        line := line.push byte
  if needsReceipt then return .error "invalid-receipt"
  let some s := state | return .error "empty-record"
  if !line.isEmpty then return .error "truncated-record"
  return summary s (if mode == "recount-with-receipt" then "recount" else mode)

end SafeVote.Box
