import SafeVote.Format2.CurveShuffleCommitments
import SafeVote.Format2.CurveShuffleProof
import SafeVote.Format2.ShuffleTransport
import SafeVote.Profile.P384Hash

/-! Bounded P-384 shuffle diagnostic. The caller pins the provisional domain tag,
the stage context, the two matrices and the proof root. This module supplies
no election default for the tag and does not admit a signed stage. -/
namespace SafeVote.Format2.CurveShuffle
open Profile Cbor
open ShuffleTranscript (Rows Context statement vector)

def generators (dst : Bytes) (c : Context) (n : Nat) : Check (List Bytes) := do
  require (0 < n && n ≤ 64) "limits.exceeded"
  require (c.mixer > 0) "proof.shuffle"
  let mut out := #[]
  for i in [:n+1] do
    -- The diagnostic takes the leftmost 32 octets of the suite hash as the
    -- message to RFC 9380. The inner XMD hash is SHA-384.
    let seed := (Sig.Sha512.sha512 (ShuffleTranscript.generatorInput c i)).extract 0 32
    let some pt := P384.hashToCurve dst seed | throw "proof.shuffle"
    let raw := P384.suite.encode pt
    require (pt != P384.suite.one && pt != P384.suite.g && P384.suite.member pt &&
      !out.contains raw) "proof.shuffle"
    out := out.push raw
  return out.toList

abbrev Bases (dst : Bytes) (c : Context) (n : Nat) :=
  {gs : List Bytes // generators dst c n = .ok gs}

def derive (dst : Bytes) (c : Context) (n : Nat) : Check (Bases dst c n) :=
  match h : generators dst c n with
  | .ok gs => .ok ⟨gs,h⟩
  | .error why => .error why

def compareBases {dst c n} (derived : Bases dst c n) (claimed : List Bytes) : Check Unit :=
  require (derived.val == claimed) "proof.shuffle"

/-- The two point vectors and two scalar vectors cost 202 bytes per row.
The column responses cost 50 bytes each. Include the five array heads,
the outer head and four individual scalars. -/
def proofBytes (n w : Nat) :=
  202*n + 50*w + 201 + 4*ShuffleCapacity.arrayHeadBytes n + ShuffleCapacity.arrayHeadBytes w

abbrev Proof (n w : Nat) := {b : ShuffleProof.Body // ShuffleProof.CurveValid n w b}

/-- All proofs under the bounded matrix limits fit in one 1 MiB chunk.
Require exactly that one chunk, its index, size, root and canonical body. -/
def readProof (n w : Nat) (pin : Digest) (chunks : List ShuffleTransport.Chunk) :
    Check (Proof n w) := do
  require (0 < n && n ≤ 64 && 0 < w && n*w ≤ 256) "limits.exceeded"
  let [chunk] := chunks | throw "invalid-wire"
  require (chunk.index == 0 && chunk.bytes.size == proofBytes n w &&
    chunk.bytes.size ≤ ShuffleTransport.chunkBytes) "invalid-wire"
  require (Log.leafHash chunk.bytes == pin.val) "row.body-digest"
  match h : ShuffleProof.readCurve n w chunk.bytes with
  | .ok b => return ⟨b,(ShuffleProof.readCurve_ok h).2.2⟩
  | .error why => throw why

def batchFor (s : Value) (b : ShuffleProof.Body) : List Nat :=
  (List.range b.permutation.length).map fun i =>
    P384.suite.challenge ("sv2/mix-batch\x00".toUTF8 ++
      Cbor.encode (.array [s,vector b.permutation,.uint i.toUInt64]))

def challengeFor (s : Value) (b : ShuffleProof.Body) (t : Value) : Nat :=
  P384.suite.challenge ("sv2/mix\x00".toUTF8 ++
    Cbor.encode (.array [s,vector b.permutation,vector b.chain,t]))

def verifyChecked (dst : Bytes) (c : Context) (prior next : Rows) (n w : Nat)
    (derived : Bases dst c n) (proof : Proof n w) : Check Unit := do
  let size ← ShuffleTranscript.bounded prior next
  require (size == (n,w)) "proof.shuffle"
  -- Bound every byte string before the repeated hashing of the full statement.
  require (c.key.size == P384.suite.eltBytes && (prior ++ next).all fun row =>
    row.all fun (a,b) => a.size == P384.suite.eltBytes && b.size == P384.suite.eltBytes)
    "suite.element"
  let s := statement c derived.val prior next
  let t ← CurveShuffleCommitments.reconstruct prior next c.key derived.val
    (batchFor s proof.val) proof.val
  require (num proof.val.challenge == challengeFor s proof.val t) "proof.shuffle"

/-- The claimed generator list can only be compared against an independent
derivation. The derivation supplies the points used in both challenges. -/
def verify (dst : Bytes) (c : Context) (prior next : Rows) (claimed : List Bytes)
    (pin : Digest) (chunks : List ShuffleTransport.Chunk) : Check Unit := do
  let (n,w) ← ShuffleTranscript.bounded prior next
  let proof ← readProof n w pin chunks
  let gs ← derive dst c n
  compareBases gs claimed
  verifyChecked dst c prior next n w gs proof

end SafeVote.Format2.CurveShuffle
