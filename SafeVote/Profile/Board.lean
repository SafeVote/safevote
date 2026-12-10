import SafeVote.Profile.Crypto

namespace SafeVote.Profile

structure Signature where
  signer : Nat
  bytes : Bytes

def quorum (keys : List Bytes) (message : Bytes) (sigs : List Signature) : Bool :=
  3 ≤ sigs.length && sigs.length ≤ 4 && decide (sigs.map Signature.signer).Nodup &&
  sigs.all fun s => (keys[s.signer]?).any (signatureOK · message s.bytes)

end SafeVote.Profile
