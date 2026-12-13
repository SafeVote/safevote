import SafeVote.Reconcile.ChannelVectors
import SafeVote.Reconcile.ChannelTypes

namespace SafeVote.Reconcile.ChannelProof
open Profile

/-- The raw source digests and their signatures stay in the private
compilation. Each public commitment has independent outer randomness. -/
def sealLabels (key : Nat) (labels : List Bytes) (coins : List Nat) :
    Except String (List Cipher) := do
  require (labels.length == 8 && labels.all (·.size == 32)) "private.shape"
  require (key != 1 && member key) "private.group"
  require (coins.length == 8 && coins.all (fun r => 0 < r && r < q) && coins.Nodup)
    "private.nonce"
  return coins.zipWith (fun r label => «seal» key r (power g (num label % q))) labels

end SafeVote.Reconcile.ChannelProof
