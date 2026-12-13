import SafeVote.Format2.ShuffleTranscript
import SafeVote.Format2.ShuffleCell

/-! Integer TW proof production for the small synthetic open-count rehearsal.
The caller supplies one rehearsal seed. The same seed and stage reproduce the
same permutation, ciphertexts and proof. Keep seeds and witnesses off the wire. -/
namespace SafeVote.Format2.TestShuffle
open Profile ShuffleTranscript

/-- Include both pins for this stage's predecessor (root and input), the mixer,
    unit, key and stage number before naming an individual synthetic draw. -/
private def coin (ctx : Context) (seed : Digest) (purpose : String) (indices : List Nat) : Nat :=
  let fields := [.bytes seed.val] ++ ctx.fields ++ [.bytes ctx.input.val, .bytes ctx.key,
    .text purpose] ++ indices.map (fun n => Cbor.Value.uint n.toUInt64)
  num (sha ("sv2/test-shuffle-mask\x00".toUTF8 ++ Cbor.encode (.array fields))) % q

private def dot (xs ys : List Nat) := ((xs.zipWith (· * ·) ys).sum) % q

/-- No permutation or randomness accompanies the stage delivered to its signer. -/
structure Stage (ctx : Context) (prior : Rows) where
  output : Rows
  proof : Bytes
  checked : Nonempty (Verified ctx prior output proof)

def prove (ctx : Context) (prior : Rows) (seed : Digest) : Check (Stage ctx prior) := do
  let n := (prior.take 4).length
  require (0 < n && n ≤ 3 && prior.all (fun row => (row.take 3).length == 2)) "class.unsupported"
  require (ctx.key.size == 512 && prior.all (fun row => row.all (fun (a,b) =>
    a.size == 512 && b.size == 512))) "proof.shuffle"
  let draws := coin ctx seed
  let indices := List.range n
  let columns := [0,1]
  let ranks := indices.map (fun i => (draws "order" [i], i))
  require (ranks.map Prod.fst).Nodup "proof.shuffle"
  let order := (ranks.mergeSort (fun a b => a.1 ≤ b.1)).map Prod.snd
  let refresh := indices.map (fun i => columns.map (fun j => draws "reencrypt" [i,j]))
  require (refresh.flatten.all (· != 0) && refresh.flatten.Nodup) "proof.shuffle"
  let output : Rows := (order.zip refresh).map fun (i,rs) =>
    prior[i]!.zipWith (fun cell r =>
      ShuffleOpening.encode (int4096.times (ShuffleOpening.decode cell)
        (int4096.lifted (num ctx.key) r 0))) rs
  let bases ← generatorsFor ctx n
  let blinds := indices.map (fun i => draws "commit-permutation" [i])
  let permutation := blinds.zipIdx.map (fun (r,i) =>
    point (mul (power g r) (num bases[1 + order.idxOf i]!)))
  let publicStatement := statement ctx bases prior output
  let provisional : ShuffleProof.Body := ⟨permutation, [], scalar 0, scalar (draws "sum" []),
    scalar (draws "product" []), scalar (draws "weighted" []),
    columns.map (fun j => scalar (draws "column" [j])),
    indices.map (fun i => scalar (draws "link" [i])),
    indices.map (fun i => scalar (draws "permuted" [i]))⟩
  let batch := batchFor publicStatement provisional
  let permuted := order.map (fun i => batch[i]!)
  let links := indices.map (fun i => draws "chain" [i])
  let mut previous := num bases[0]!
  let mut productBlind := 0
  let mut chain := #[]
  for (blind, factor) in links.zip permuted do
    previous := mul (power g blind) (power previous factor)
    chain := chain.push (point previous)
    productBlind := (blind + factor * productBlind) % q
  -- At challenge zero the reconstructed commitments contain just the masks.
  let masks := {provisional with chain := chain.toList}
  let commitments ← ShuffleCommitments.reconstruct prior output ctx.key bases masks batch
  let challenge := challengeFor publicStatement masks commitments
  let respond := fun (mask : Bytes) (secret : Nat) =>
    scalar ((num mask + q - ((challenge * secret) % q)) % q)
  let columnSecrets := columns.map (fun j => q - dot (refresh.map (fun rs => rs[j]!)) permuted)
  let proof := ShuffleProof.encode {masks with
    challenge := scalar challenge
    sum := respond masks.sum blinds.sum
    product := respond masks.product productBlind
    weighted := respond masks.weighted (dot blinds batch)
    columns := masks.columns.zipWith respond columnSecrets
    links := masks.links.zipWith respond links
    permuted := masks.permuted.zipWith respond permuted}
  let checked ← verify ctx prior output proof
  return ⟨output,proof,⟨checked⟩⟩

end SafeVote.Format2.TestShuffle
