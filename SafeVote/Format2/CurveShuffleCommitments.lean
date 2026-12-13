import SafeVote.Format2.ShuffleTranscript
import SafeVote.Profile.P384
import SafeVote.Profile.Suite.Encryption

/-! Reconstruct the public Terelius–Wikström commitments in the P-384 suite.
    The caller derives the bases and both Fiat–Shamir challenges. -/
namespace SafeVote.Format2.CurveShuffleCommitments
open Profile Cbor
open Sig.Ecdsa (Point)

private abbrev group := P384.suite

private def readPoint (raw : Bytes) : Check Point :=
  match P384.decode raw with
  | some p => .ok p
  | none => .error "suite.element"

private def scalarOK (raw : Bytes) : Bool := raw.size == group.scalarBytes && num raw < group.q

private def element (p : Point) : Value := .bytes (group.encode p)

private def twoPowers (a : Point) (x : Nat) (b : Point) (y : Nat) : Point :=
  group.mul (group.power a x) (group.power b y)

private def weighted (points : List Point) (scalars : List Nat) : Point :=
  (points.zip scalars).foldl (fun acc (p,s) => group.mul acc (group.power p s)) group.one

/-- Decode each ciphertext once, accumulating both coordinates across the
    rows with the same scalar. Dimensions are checked before this traversal. -/
private def columns (width : Nat) (matrix : ShuffleTranscript.Rows) (scalars : List Nat) :
    Check (List (Cipher Point)) := do
  let mut sums : List (Cipher Point) := List.replicate width ⟨group.one, group.one⟩
  for row in matrix, s in scalars do
    sums ← (sums.zip row).mapM fun (acc, a, b) => do
      let left ← readPoint a
      let right ← readPoint b
      return group.times acc ⟨group.power left s, group.power right s⟩
  return sums

/-- The scalar responses have the mask-minus-challenge-times-witness
    convention. Only the t1 and t2 statements subtract public terms. -/
def reconstruct (input output : ShuffleTranscript.Rows) (key : Bytes) (generators : List Bytes)
    (batch : List Nat) (proof : ShuffleProof.Body) : Check Value := do
  let row :: _ := input | throw "proof.shuffle"
  let initial :: others := generators | throw "proof.shuffle"
  let n := input.length
  let w := row.length
  require (w > 0 && output.length == n && others.length == n && batch.length == n &&
    proof.permutation.length == n && proof.chain.length == n && proof.links.length == n &&
    proof.permuted.length == n && proof.columns.length == w &&
    input.all (·.length == w) && output.all (·.length == w)) "proof.shuffle"
  require ([proof.challenge,proof.sum,proof.product,proof.weighted].all scalarOK &&
    proof.columns.all scalarOK && proof.links.all scalarOK && proof.permuted.all scalarOK &&
    batch.all (· < group.q)) "proof.shuffle"
  let k ← readPoint key
  require (k != group.one) "proof.shuffle"
  let h0 ← readPoint initial
  let hs ← others.mapM readPoint
  let cs ← proof.permutation.mapM readPoint
  let ds ← proof.chain.mapM readPoint
  let permuted := proof.permuted.map num
  let e := num proof.challenge
  let mut previous := h0
  let mut links := #[]
  for d in ds, s in permuted, link in proof.links do
    links := links.push (element (group.mul (twoPowers d e previous s) (group.power group.g (num link))))
    previous := d
  let sum := group.mul (cs.foldl group.mul group.one)
    (group.power (hs.foldl group.mul group.one) (group.q - 1))
  let total := batch.foldl (fun a u => a * u % group.q) 1
  let endpoint := group.mul previous (group.power h0 ((group.q - total) % group.q))
  let t1 := twoPowers sum e group.g (num proof.sum)
  let t2 := twoPowers endpoint e group.g (num proof.product)
  let t3 := group.mul (twoPowers (weighted cs batch) e group.g (num proof.weighted)) (weighted hs permuted)
  let prior ← columns w input batch
  let next ← columns w output permuted
  let mut pairs := #[]
  for a in prior, b in next, response in proof.columns do
    let s := num response
    let left := group.mul (twoPowers a.a e group.g s) b.a
    let right := group.mul (twoPowers a.b e k s) b.b
    pairs := pairs.push (.array [element left, element right])
  return ShuffleCommitments.Fields.value ⟨element t1, element t2, element t3, pairs.toList, links.toList⟩

end SafeVote.Format2.CurveShuffleCommitments
