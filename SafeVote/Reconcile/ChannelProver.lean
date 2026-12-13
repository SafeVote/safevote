import SafeVote.Reconcile.ChannelSeal
import SafeVote.Reconcile.ChannelStatement
import SafeVote.Reconcile.HiddenProver

/-! Proving side of the five-channel example. The verifier sees only the
sealed alternatives and the independently pinned close. Source openings
and the actual branch are held by the private preparation process. -/
namespace SafeVote.Reconcile.ChannelProof
open Profile

/-- Each branch has eight source commitments. The actual sources are
sealed independently, using the final eight nonces in this block. -/
def prepareClose (rotation key origin : Nat) (referenceLabels : List (List Bytes))
    (rows : List (List Cipher)) (actual : List Bytes) (coins : List Nat) :
    Except String Close := do
  require (rotation < 5 && origin < origins && referenceLabels.length == 3 && coins.length == 60 &&
    coins.Nodup) "private.shape"
  let alternatives ← referenceLabels.zipIdx.mapM fun (labels,i) =>
    sealLabels key labels ((coins.drop (8*i)).take 8)
  let vectors ← sealRows key rows ((coins.drop 24).take 28)
  let sources ← sealLabels key actual (coins.drop 52)
  let references := alternatives.map (offsetLabel (q - origin))
  return ⟨⟨rotation,key,references,vectors.rotateLeft origin⟩,sources⟩

/-- Show that the independently sealed source labels and the rerandomized
output coordinates refer to the same branch. The selected alternative's
eight witnesses are differences of nonces modulo the subgroup order. -/
def prove (c : Close) (branch origin : Nat) (closingCoins proofCoins : List Nat) :
    Except String Packet := do
  let some (sparse, rejected) := shapes[branch]? | throw "private.shape"
  let coins := closingCoins ++ proofCoins
  require (closingCoins.length == 60 && origin < origins && proofCoins.length == 4 + shapes.length * origins * 13 &&
    coins.all (fun r => 0 < r && r < q) && coins.Nodup) "private.nonce"
  let key := c.catalogue.key
  let inputs ← aggregate c.catalogue.rotation sparse rejected (c.catalogue.vectors.rotateRight origin)
  let rerandomizers := proofCoins.take 4
  let totals := inputs.zipWith (fun ct r => ct.times («seal» key r 1)) rerandomizers
  let reference := (closingCoins.drop (8*branch)).take 8
  let witness := (closingCoins.drop 52).zipWith (fun r s => (r + q - s) % q) reference
  let alternatives ← statements c totals
  let proof ← Hidden.proveWide (context c totals) alternatives
    (branch * origins + origin) (witness ++ rerandomizers)
    (proofCoins.drop 4)
  return ⟨c,totals,proof⟩

end SafeVote.Reconcile.ChannelProof
