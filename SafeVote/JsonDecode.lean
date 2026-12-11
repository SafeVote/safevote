import Lean.Data.Json
import Hash.Sha256.Api

/-! Basic JSON values shared by the log diagnostics and private reconciliation. -/
namespace SafeVote.JsonDecode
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

end SafeVote.JsonDecode
