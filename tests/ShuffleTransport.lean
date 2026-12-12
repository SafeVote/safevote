import SafeVote.Format2.ShuffleTransport

/-! Transport fixtures for one integer shuffle unit. Points are the 512-byte
    identity and scalars are zero. The transport checks their canonical binary
    layout and commitment, not their suitability as a shuffle proof. Expected
    roots were calculated independently with hashlib.sha256, prefixing each
    file chunk with 0 and each pair of subtree digests with 1 (RFC 9162). -/
open SafeVote SafeVote.Profile SafeVote.Format2 ShuffleTransport

private def fixture (n w : Nat) : Bytes :=
  let points := List.replicate n (point 1)
  let response := scalar 0
  let scalars := List.replicate n response
  ShuffleProof.encode ⟨points, points, response, response, response, response,
    List.replicate w response, scalars, scalars⟩

private def pin (hex : String) : IO Digest := do
  let some raw := Hash.Sha256.Hex.decode? hex | throw (IO.userError "invalid hex fixture")
  if h : raw.size = 32 then return ⟨raw, h⟩ else throw (IO.userError "invalid root fixture")

private def splitFile (file : Bytes) : List Chunk :=
  (List.range (chunkCount file.size)).map fun i =>
    ⟨i, file.extract (i*chunkBytes) ((i+1)*chunkBytes)⟩

private def next : StateM (List Chunk) (Option Chunk) := fun xs => (xs.head?, xs.tail)

private def check (n w : Nat) (root : Digest) (chunks : List Chunk) : Check Unit :=
  ((verify n w root next).run.run chunks).1

private def refuse (label why : String) (answer : Check Unit) : IO Unit :=
  match answer with
  | .ok _ => throw (IO.userError s!"{label}: accepted")
  | .error e => unless e == why do throw (IO.userError s!"{label}: expected {why}, got {e}")

private def county (n w count tail : Nat) (hex : String) : IO Unit := do
  let file := fixture n w
  let chunks := splitFile file
  unless chunks.length == count && chunks.getLast?.map (·.bytes.size) == some tail do
    throw (IO.userError s!"wrong chunk boundaries for {n} rows")
  let _ ← IO.ofExcept (check n w (← pin hex) chunks)
  IO.println s!"{n} rows × {w} columns, {file.size} proof bytes in {count} chunks"

def main (args : List String) : IO Unit := do
  let root ← pin "5bb13a7a096955ca16b7bb8121a428a5a9000b507a3d8d1d6b3de8915bf6c02d"
  let other ← pin "159f5b2848a9f26578658969bd70bcb2e4915e998849ba640f940c290b7d9a6b"
  let raw := fixture 3 2
  let one := fun (b : Bytes) => [Chunk.mk 0 b]
  let _ ← IO.ofExcept (check 3 2 root (one raw))
  refuse "changed commitment" "row.body-digest" (check 3 2 other (one raw))
  refuse "changed point payload" "row.body-digest" (check 3 2 root (one (raw.set! 10 9)))
  refuse "same-sized noncanonical CBOR" "proof.shuffle" (check 3 2 root (one (raw.set! 1 0x9f)))
  refuse "wrong dimensions" "invalid-wire" (check 3 1 root (one raw))
  -- These dimensions trade 17 rows for 549 columns at identical encoded length.
  let equalSize := fixture 1 1000
  unless equalSize.size == ShuffleCapacity.proofBytes 18 451 do
    throw (IO.userError "dimension substitution fixture")
  refuse "same-length dimension substitution" "proof.shuffle" (check 18 451 root (one equalSize))
  refuse "zero rows" "invalid-arguments" (check 0 2 root [])
  refuse "oversize CBOR width" "invalid-arguments" (check 3 (2^64) root [])
  refuse "missing final chunk" "invalid-wire" (check 3 2 root [])
  refuse "extra chunk after final" "invalid-wire" (check 3 2 root (one raw ++ [⟨1,.empty⟩]))
  -- The 1 MiB cut bisects the 0x58 0x20 header of a scalar byte string.
  let seam ← pin "38903ff5e79095320807a98b1db75700347b1fbcd9bb3acb430b76c9c331efcc"
  let [left,right] := splitFile (fixture 1000 1) | throw (IO.userError "two-chunk fixture")
  let _ ← IO.ofExcept (check 1000 1 seam [left,right])
  refuse "split header first byte" "proof.shuffle" (check 1000 1 seam
    [{left with bytes := left.bytes.set! (chunkBytes-1) 0x59},right])
  refuse "split header second byte" "proof.shuffle" (check 1000 1 seam
    [left,{right with bytes := right.bytes.set! 0 31}])
  let [a,b,c] := splitFile (fixture 2000 1) | throw (IO.userError "three-chunk fixture")
  let _ ← IO.ofExcept (check 2000 1 other [a,b,c])
  refuse "reordered indexed chunks" "invalid-wire" (check 2000 1 other [b,a,c])
  refuse "missing middle chunk" "invalid-wire" (check 2000 1 other [a,c])
  refuse "truncated first chunk" "invalid-wire"
    (check 2000 1 other [{a with bytes := a.bytes.extract 0 (a.bytes.size-1)},b,c])
  refuse "extra final byte" "invalid-wire" (check 2000 1 other [a,b,{c with bytes := c.bytes.push 0}])
  IO.println "Chunk ordering, framing, CBOR boundaries, dimensions and root checks passed."
  if args == ["--county"] then
    county 48898 1 52 212812 "bb941d32c0845b7a315571c36465a1203cf011cbc820a0c394ae854b77e1c34d"
    county 48898 5 52 212948 "acee392111c22ca4201ad10182ed9d6dd73d2e57a929fa449e8a26f4e91a50a5"
    county 50000 1 53 374232 "4643b8eadfdd546374122aba830dde429203bfa1f08d4dd7af69b76839b481d8"
  else unless args.isEmpty do throw (IO.userError "expected only --county")
