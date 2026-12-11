import Lean.Data.Json
import SafeVote.Format2.StreamIO
import SafeVote.Log.Stream
import SafeVote.Log.Text

/-! Offline replay of the public leaf bytes for two already trusted heads. -/
namespace SafeVote.Format2.LogStream
open Profile StreamIO

private def readLeaf (input : IO.FS.Stream) : Session Bytes := do
  let frame ← readExact input 2 "invalid-wire"
  return Log.leafHash (← readExact input (num frame) "invalid-wire")

private def parseHead (count hex : String) : Option (Nat × Bytes) := do
  let size ← Log.readDecimal count.toUTF8
  guard (hex.utf8ByteSize == 64)
  let hash ← Hash.Sha256.Hex.decode? hex
  return (size, hash)

private def check (input : IO.FS.Stream) (args : List String) : Session String := do
  let [a, b, c, d] := args | throw "invalid-arguments"
  let some (prior, oldRoot) := parseHead a b | throw "invalid-arguments"
  let some (size, newRoot) := parseHead c d | throw "invalid-arguments"
  unless prior ≤ size do throw Log.Refusal.consistency
  if prior == size && oldRoot != newRoot then throw Log.Refusal.conflict
  let (old, current) ← Log.Stream.roots (readLeaf input) prior size
  unless (← input.read 1).isEmpty do throw "invalid-wire"
  unless old == oldRoot && current == newRoot do throw Log.Refusal.consistency
  return (Lean.Json.mkObj [("priorSize", Lean.toJson prior), ("size", Lean.toJson size),
    ("priorRoot", Lean.toJson (Hash.Sha256.Hex.encode old)),
    ("root", Lean.toJson (Hash.Sha256.Hex.encode current))]).compress

def run (input : IO.FS.Stream) (args : List String) : IO UInt32 := do
  match ← (check input args).run with
  | .error e => IO.println ("refuse " ++ e); return 1
  | .ok report => IO.println report; return 0

end SafeVote.Format2.LogStream
