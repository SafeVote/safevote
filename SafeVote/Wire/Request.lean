import SafeVote.Wire.Decode

namespace SafeVote.Wire
open Lean

def maxBytes : Nat := 1048576

/-- Bound nesting and token sizes before entering the general JSON parser. v1 uses
    arrays and unescaped ASCII strings exclusively. Counts in requests are decimal strings. -/
def lexicalCheck (bs : ByteArray) : Decode Unit := do
  if bs.size > maxBytes then throw "request-limit"
  let mut quoted := false
  let mut depth := 0
  let mut length := 0
  for b in bs do
    if b == 34 then
      quoted := !quoted
      length := 0
    else if quoted then
      if !((b >= 65 && b <= 90) || (b >= 97 && b <= 122) || (b >= 48 && b <= 57) ||
           b == 45 || b == 46 || b == 95) then throw "invalid-wire"
      length := length + 1
      if length > 617 then throw "token-limit"
    else if b == 91 then
      depth := depth + 1
      if depth > 12 then throw "depth-limit"
    else if b == 93 then
      if depth == 0 then throw "invalid-wire"
      depth := depth - 1
    else if !(b == 44 || b == 32 || b == 9 || b == 10 || b == 13) then
      throw "invalid-wire"
  if quoted || depth != 0 then throw "invalid-wire"

/-- The hosted box checks and the archived model tests use the same bounded
    JSON envelope. Each driver selects its own operations. -/
def decodeRequest (bytes : ByteArray) : Decode (String × Json × Json) := do
  lexicalCheck bytes
  let some input := String.fromUTF8? bytes | throw "invalid-wire"
  match ← (Json.parse input).mapError (fun _ => "invalid-wire") with
  | .arr #[.str "safevote-1", .str op, first, second] => return (op, first, second)
  | .arr #[.str version, _, _, _] =>
    throw (if version == "safevote-1" then "unknown-operation" else "unknown-version")
  | _ => throw "invalid-wire"

def render : Decode Json → String
  | .ok v => (Json.mkObj [("version", 1), ("ok", true), ("result", v)]).compress
  | .error e => (Json.mkObj [("version", 1), ("ok", false), ("error", e)]).compress

end SafeVote.Wire
