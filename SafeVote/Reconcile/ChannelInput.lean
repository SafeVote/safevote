import SafeVote.Reconcile.Codec

/-! Private office input. The batch uses three independently retained pins.
    Each salt is an unverified opening until its commitment is checked. -/
namespace SafeVote.Reconcile.ChannelInput
open Lean SafeVote.JsonDecode

private def opening : Json → Decode (String × ByteArray)
  | .arr #[person, salt] => do
    let id ← string person
    if !validId id then throw "invalid-opening"
    let hex ← string salt
    if hex.utf8ByteSize != 64 then throw "invalid-opening"
    let some bytes := Hash.Sha256.Hex.decode? hex | throw "invalid-opening"
    if Hash.Sha256.Hex.encode bytes != hex then throw "invalid-opening"
    return (id, bytes)
  | _ => .error "invalid-opening"

/-- Parse a bounded pair of the authenticated request and private openings. -/
def read (planPin inventoryPin reviewPin : String) (bytes : ByteArray) :
    Except String (Batch × List (String × ByteArray)) := do
  let .arr #[request, openings] ← Codec.readJson bytes | throw "invalid-wire"
  let batch ← Codec.readBatchValue planPin inventoryPin reviewPin request
  return (batch, ← items openings 256 opening)

end SafeVote.Reconcile.ChannelInput
