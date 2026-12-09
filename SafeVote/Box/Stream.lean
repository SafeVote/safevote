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
  let .ok wanted := receipt.mapM (fun s => parse s.toUTF8) | return .error "invalid-receipt"
  let mut state := none
  let mut line := ByteArray.empty
  repeat
    let chunk ← input.read 65536
    if chunk.isEmpty then break
    for byte in chunk do
      if byte == 10 then
        match consume pin wanted state line with
        | .error err => return .error err
        | .ok s => state := some s
        line := ByteArray.empty
      else
        if line.size ≥ maxBytes then return .error "request-limit"
        line := line.push byte
  let some s := state | return .error "empty-record"
  if !line.isEmpty then return .error "truncated-record"
  return summary s mode

end SafeVote.Box
