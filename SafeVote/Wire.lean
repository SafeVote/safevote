import SafeVote.Box.Protocol
import SafeVote.Wire.Request

namespace SafeVote.Wire
open Lean

/-- One-shot public checks used by the legacy hosted service. -/
def evaluate (bytes : ByteArray) : Decode Json := do
  let (op, trust, body) ← decodeRequest bytes
  if ["box-config", "box-envelope", "box-receipt"].contains op then Box.run op trust body
  else throw "unknown-operation"

end SafeVote.Wire
