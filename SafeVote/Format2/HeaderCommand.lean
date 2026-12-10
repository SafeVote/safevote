import SafeVote.Format2.BallotHeader
import SafeVote.Cbor.Tool

/-! # Batch driver for the format 2 header binding

Each line is `version electionCode entry body`, a decimal uint64 and three
lowercase hexadecimal strings (`-` for empty bytes). A reply is `accept tracker`,
`refuse code`, or `fault invalid-line` for a malformed test request. -/

namespace SafeVote.Format2.HeaderCommand

private def readVersion (s : String) : Option UInt64 := do
  guard (s.utf8ByteSize ≤ 20)
  let n ← s.toNat?
  guard (n < 2 ^ 64)
  return n.toUInt64

private def bytes (s : String) : Option ByteArray :=
  if s == "-" then some .empty else if s.isEmpty then none else Cbor.unhex s

private def check (version : UInt64) (election raw body : ByteArray) :
    Except String String := do
  if h : election.size = 32 then
    let entry ← LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw
    let _ ← BallotHeader.bind version ⟨election, h⟩ entry body
    return Hash.Sha256.Hex.encode entry.id.val
  else throw "encoding.shape"

def reply (line : String) : String :=
  match line.trimAsciiEnd.toString.splitOn " " with
  | [v, k, e, b] =>
    match readVersion v, bytes k, bytes e, bytes b with
    | some version, some election, some entry, some body =>
      match check version election entry body with
      | .ok tracker => "accept " ++ tracker
      | .error reason => "refuse " ++ reason
    | _, _, _, _ => "fault invalid-line"
  | _ => "fault invalid-line"

def serve (input output : IO.FS.Stream) : IO UInt32 := do
  repeat
    let line ← input.getLine
    if line.isEmpty then break
    output.putStrLn (reply line)
  output.flush
  return 0

end SafeVote.Format2.HeaderCommand
