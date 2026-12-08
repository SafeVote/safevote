import Lean.Data.Json
import Hash.Sha256.Api

namespace SafeVote.Wire
open Lean

abbrev Decode := Except String

def string (j : Json) : Decode String := j.getStr?.mapError (fun _ => "invalid-wire")

def decimal (j : Json) : Decode Nat := do
  let s ← string j
  if s.isEmpty || (s.length > 1 && s.startsWith "0") || !s.toList.all Char.isDigit then
    throw "invalid-decimal"
  match s.toNat? with
  | some n => return n
  | none => throw "invalid-decimal"

def items (j : Json) (max : Nat) (decode : Json → Decode α) : Decode (List α) := do
  let .arr xs := j | throw "invalid-wire"
  if xs.size > max then throw "collection-limit"
  return (← xs.mapM decode).toList

def hexBytes (j : Json) : Decode ByteArray := do
  let some bytes := Hash.Sha256.Hex.decode? (← string j) | throw "invalid-hex"
  return bytes

def hex32 (j : Json) : Decode ByteArray := do
  let bytes ← hexBytes j
  if bytes.size != 32 then throw "invalid-hex"
  return bytes

/-- Canonical 256-byte chunks keep the original v1 token and request bounds. -/
def hexChunks (j : Json) (max : Nat) : Decode ByteArray := do
  let .arr xs := j | throw "invalid-wire"
  if xs.size > (max + 255) / 256 then throw "collection-limit"
  let mut result := ByteArray.empty
  for h : i in [:xs.size] do
    let chunk ← hexBytes xs[i]
    if chunk.isEmpty || chunk.size > 256 || (i + 1 < xs.size && chunk.size != 256) then
      throw "invalid-chunk"
    result := result ++ chunk
  return result

end SafeVote.Wire
