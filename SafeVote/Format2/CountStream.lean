import SafeVote.Format2.CountSession
import Lean.Data.Json

/-! Test-only count verification over one pinned close. A statement confirms
    just the accepted prefix. Only exact EOF after all contests yields done.
    The final witnessed tally still requires the separate count checks. -/
namespace SafeVote.Format2.CountStream
open Profile
open Lean (Json toJson)

private abbrev Session := ExceptT String IO

-- Never read ahead into the next frame. The sender can wait for acceptance
-- of the current row before providing any part of the next one.
private def readExact (input : IO.FS.Stream) (size : Nat) (empty : String) :
    Session Bytes := do
  let mut bytes := ByteArray.emptyWithCapacity size
  while bytes.size < size do
    let chunk ← input.read (min 65536 (size - bytes.size)).toUSize
    if chunk.isEmpty then throw (if bytes.isEmpty then empty else "invalid-wire")
    bytes := bytes ++ chunk
  return bytes

private def field (input : IO.FS.Stream) (limit : Nat) (empty := "invalid-wire") :
    Session Bytes := do
  let size := num (← readExact input 4 empty)
  if size == 0 then throw "invalid-wire"
  if size > limit then throw "limits.exceeded"
  readExact input size "invalid-wire"

private def line (output : IO.FS.Stream) (text : String) : IO Unit := do
  output.putStrLn text
  output.flush

private def verify (input output : IO.FS.Stream) (definition election : Bytes) :
    Session Unit := do
  let pin ← liftExcept (DefinitionReport.digest definition)
  let code ← liftExcept (DefinitionReport.digest election)
  let closed ← field input TallyWire.maxBytes
  let mut state ← liftExcept (CountSession.start pin code closed)
  if CountSession.complete state then throw "tally.rows"
  line output "ready"
  let mut remaining := TallyWire.maxBytes
  let mut returned := 0
  for _ in [:256] do
    -- Reserve both length words and at least one byte in each field.
    if remaining < 10 then throw "limits.exceeded"
    let entry ← field input (min Log.maxEntryBytes (remaining - 9)) "tally.rows"
    let body ← field input (remaining - 8 - entry.size)
    remaining := remaining - 8 - entry.size - body.size
    let (next, raw) ← liftExcept (CountSession.step state ⟨entry,body⟩)
    returned := returned + 4 + raw.size
    if returned > TallyWire.maxBytes then throw "limits.exceeded"
    let some encoded := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
    line output (Json.mkObj [("statement", toJson encoded)]).compress
    state := next
    if CountSession.complete state then break
  unless CountSession.complete state do throw "tally.rows"
  unless (← input.read 1).isEmpty do throw "invalid-wire"

def run (input output : IO.FS.Stream) (definition election : Bytes) : IO UInt32 := do
  match ← (verify input output definition election).run with
  | .ok () => line output "done"; return 0
  | .error reason => line output ("refuse " ++ reason); return 1

end SafeVote.Format2.CountStream
