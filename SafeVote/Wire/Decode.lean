import SafeVote.JsonDecode

namespace SafeVote.Wire
open Lean

export SafeVote.JsonDecode (Decode string decimal items hexBytes)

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
