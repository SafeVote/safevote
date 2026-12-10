import SafeVote.Format2.TestEnrollment

namespace SafeVote.Format2.SigningEnrollment

def context : ByteArray := TestEnrollment.context

/-- Validate the transcript itself. The device independently checks its own
    key and expected election pins with TestEnrollment.matching before signing. -/
def valid (input : ByteArray) : Bool := Id.run do
  if input.size > 8500 then return false
  let .ok (.array [_, .bytes definition, .bytes roll, .bytes code, _, .uint slot, .array keys]) :=
    Cbor.decode ⟨4, 8500⟩ input | return false
  let some (.bytes key) := keys[slot.toNat]? | return false
  if hd : definition.size = 32 then
    if hr : roll.size = 32 then
      if hc : code.size = 32 then
        let binding : TestEnrollment.Binding := ⟨⟨definition, hd⟩, ⟨roll, hr⟩, ⟨code, hc⟩⟩
        return (TestEnrollment.matching binding key input).isOk
  return false

end SafeVote.Format2.SigningEnrollment
