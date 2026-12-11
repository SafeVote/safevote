import SafeVote.Profile.Crypto

/-! Length-delimited fields and flushed replies shared by the two streaming commands. -/
namespace SafeVote.Format2.StreamIO
open Profile

abbrev Session := ExceptT String IO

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

def field (input : IO.FS.Stream) (limit : Nat) (empty := "invalid-wire") :
    Session Bytes := do
  let size := num (← readExact input 4 empty)
  if size == 0 then throw "invalid-wire"
  if size > limit then throw "limits.exceeded"
  readExact input size "invalid-wire"

def line (output : IO.FS.Stream) (text : String) : IO Unit := do
  output.putStrLn text
  output.flush

end SafeVote.Format2.StreamIO
