import SafeVote.Wire
import SafeVote.Box.Recount

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire

/-- One bounded line that is exactly the compact encoding of the value it holds. -/
def parse (bytes : Bytes) : Check Json := do
  lexicalCheck bytes
  let some input := String.fromUTF8? bytes | throw "invalid-wire"
  let j ← (Json.parse input).mapError (fun _ => "invalid-wire")
  require (input == j.compress) "noncanonical-record"
  return j

/-- One record line: the header when there is no state yet, otherwise one `step`. -/
def consume (pin : Bytes) (wanted : Option Json) (s : Option Recount) (line : Bytes) :
    Check Recount := do
  let j ← parse line
  match s with
  | none => return { board := ← beginBoard pin wanted j }
  | some x => step x j

/-- What the reader holds between bytes: whether the private receipt line is
    still expected, the recount state after the last complete line, and the
    bytes of the line in progress. -/
structure Reader where
  pin : Bytes
  needsReceipt : Bool
  wanted : Option Json
  state : Option Recount := none
  line : Bytes := ByteArray.empty

/-- Argument checks made before any input is read. The private receipt is a
    separate, bounded first line. It never enters the public board or its hash
    chain, or the host's process arguments. -/
def Reader.start (mode expected : String) (receipt : Option String) : Check Reader :=
  match hex32 (.str expected) with
  | .error _ => .error "invalid-pin"
  | .ok pin =>
    let needsReceipt := mode == "recount-with-receipt"
    if needsReceipt && receipt.isSome then .error "invalid-arguments"
    else match receipt.mapM (fun s => parse s.toUTF8) with
      | .error _ => .error "invalid-receipt"
      | .ok initial => .ok { pin, needsReceipt, wanted := initial }

/-- A complete line: the receipt if one is still expected, otherwise a record line. -/
def Reader.newline (r : Reader) : Check Reader :=
  if r.needsReceipt then
    match parse r.line with
    | .error _ => .error "invalid-receipt"
    | .ok ticket =>
      .ok { r with wanted := some ticket, needsReceipt := false, line := ByteArray.empty }
  else
    match consume r.pin r.wanted r.state r.line with
    | .error err => .error err
    | .ok s => .ok { r with state := some s, line := ByteArray.empty }

/-- One byte: end the line, or extend it within the size limit. -/
def Reader.byte (r : Reader) (byte : UInt8) : Check Reader :=
  if byte == 10 then r.newline
  else if r.line.size ≥ maxBytes then .error "request-limit"
  else .ok { r with line := r.line.push byte }

/-- One chunk, byte by byte, stopping at the first error. -/
def Reader.feed (r : Reader) (chunk : Bytes) : Check Reader :=
  chunk.data.foldlM Reader.byte r

/-- End of input must immediately follow a complete line in the requested stage. -/
def Reader.finish (r : Reader) (mode : String) : Check Json :=
  if r.needsReceipt then .error "invalid-receipt"
  else match r.state with
    | none => .error "empty-record"
    | some s =>
      if !r.line.isEmpty then .error "truncated-record"
      else summary s (if mode == "recount-with-receipt" then "recount" else mode)

/-- One bounded line per record. EOF must immediately follow a complete line
    in the requested stage. No partial results are returned on parse failure.
    This loop only reads chunks. `Reader` decides everything else. -/
def stream (input : IO.FS.Stream) (mode expected : String) (receipt : Option String) :
    IO (Check Json) := do
  let mut reader ← match Reader.start mode expected receipt with
    | .error err => return .error err
    | .ok start => pure start
  repeat
    let chunk ← input.read 65536
    if chunk.isEmpty then break
    match reader.feed chunk with
    | .error err => return .error err
    | .ok next => reader := next
  return reader.finish mode

end SafeVote.Box
