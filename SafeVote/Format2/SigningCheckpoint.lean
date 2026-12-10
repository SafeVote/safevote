import SafeVote.Log.Signature

/-! A checkpoint signer receives one detached subtree message. The coordinator
checks the roster and the proposed checkpoint before requesting signatures. -/
namespace SafeVote.Format2.SigningCheckpoint

def context : ByteArray := Log.checkpointContext

/-- Recover the two length-prefixed names, timestamp, tree size and root.
    Reconstructing the exact verifier input also checks the domain separator
    and requires the subtree to start at zero for both intake and witnesses. -/
def valid (input : ByteArray) : Bool := Id.run do
  let nameLenAt := "subtree/v1\n".utf8ByteSize + 1
  let some nameLen := input[nameLenAt]? | return false
  let timeAt := nameLenAt + 1 + nameLen.toNat
  let some originLen := input[timeAt + 8]? | return false
  let startAt := timeAt + 9 + originLen.toNat
  unless input.size == startAt + 8 + 8 + 32 do return false
  let name := input.extract (nameLenAt + 1) timeAt
  let origin := input.extract (timeAt + 9) startAt
  unless Log.cosignerName name && Log.cosignerName origin do return false
  let some time := Log.stamp (input.extract timeAt (timeAt + 8)) | return false
  let size := Profile.num (input.extract (startAt + 8) (startAt + 16))
  let root := input.extract (startAt + 16) input.size
  return size ≤ Log.maxNumber && input == Log.subtreeMessage name time origin 0 size root

end SafeVote.Format2.SigningCheckpoint
