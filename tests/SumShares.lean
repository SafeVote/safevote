import SafeVote.Format2.SumShares

/-! Independent 3-of-4 vector for an integer sum group. The public test
    polynomial is 7 + 3i + 2i². Guardians 1, 3 and 4 open columns with
    (aggregate nonce, mark sum) = (23,2) and (0,0). Python pow and hashlib
    with literal deterministic CBOR produced the challenges below, using
    witness 100 + 2i + j. These test witnesses must never be used to vote. -/

open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Format2.SumShares

private def digest (byte : UInt8) : Digest :=
  ⟨⟨Array.replicate 32 byte⟩, by simp [ByteArray.size]⟩

private def city : ContestShape := ⟨.of "city", 2, 2, 2, false, 0⟩

private def exponent (i : Nat) := 7 + 3*i + 2*i*i

private def share (i : UInt64) (first second : Nat) : Share :=
  let s := exponent i.toNat
  let answer := fun j c => scalar ((100 + 2*i.toNat + j + q - c*s % q) % q)
  (i, [(point (power g (23*s)), scalar first, answer 0 first),
       (point 1, scalar second, answer 1 second)])

private def one := share 1
  0x166fed7b38016e035d958dc6866e9e5ebef3ec51ca626c41ade37e9fc365e867
  0x4b235699afd2c4f025d23117f8ef5414e69802c5f55a9821330fa8147791010b

private def three := share 3
  0x66328e608831bca2be0e3393313293ff0a45c584784feee73277293cc1bd4016
  0xde31eb0804ce3ee3541a07df6ed59cbdcb8fdc0e53964beae20c60066365d288

private def four := share 4
  0x60e07a73678f1a97b3dd75ddecc7c1bc50d57c4323a92dbb114e4d095c89f4ab
  0x659d21b139e6cb4724a77c8a3d4a97317f41690ce7ec4905514c44b2c85e5bca

private def unwrap {α : Type} (r : Check α) : IO α :=
  match r with
  | .error e => throw (IO.userError e)
  | .ok x => pure x

private def refused {α : Type} (r : Check α) (expected : String) : IO Unit := do
  match r with
  | .ok _ => throw (IO.userError s!"expected {expected}")
  | .error e => unless e == expected do throw (IO.userError s!"expected {expected}, got {e}")

def main : IO Unit := do
  let keys ← unwrap (ElectionContext.Keys.read 4 (point (power g 7))
    ([1,2,3,4].map fun i => point (power g (exponent i))))
  let columns : List Cipher := [⟨power g 23, power g (7*23 + 2)⟩, ⟨1,1⟩]
  -- The same [1,1] accepted as the second aggregate below is invalid as a
  -- submitted column. The second coordinate alone may equal the identity.
  refused (ContestProof.readColumn (ContestProof.ciphertext ⟨1,1⟩)) "ballot.shape"
  let _ ← unwrap (ContestProof.readColumn (ContestProof.ciphertext ⟨g,1⟩))
  refused (ContestProof.readColumn (ContestProof.ciphertext ⟨g,p-1⟩)) "suite.element"
  let all := [one,three,four]
  let check := verify (digest 1) (digest 2) city 3 keys 3 1 columns
  let _ ← unwrap (check [2,0] all)
  -- Both inclusive endpoints, a non-bit mark and the identity product.
  let derive := recover (digest 1) (digest 2) city 3 keys 3 1 columns
  let recovered ← unwrap (derive all)
  unless recovered.totals == [2,0] do throw (IO.userError "wrong recovered totals")
  let _ ← unwrap (check recovered.totals all)
  -- The opening transcript commits to the contest ID and aggregate, so
  -- the same authentic proofs exercise stricter external range policies.
  let narrower := fun s => recover (digest 1) (digest 2) s 3 keys 3 1 columns all
  refused (narrower {city with bound := 1}) "tally.combine"
  refused (narrower {city with votesAllowed := 1}) "tally.range"
  refused (narrower {city with bound := 262144}) "limits.exceeded"
  refused (recover (digest 1) (digest 2) city 3 keys 3 0 columns all) "tally.group"
  -- Same factor count and order up to the last row. A duplicate or an index
  -- beyond the actual roster must fail before its borrowed factor is checked.
  for bad in [[one,three,one], [one,three,(0xffffffffffffffff,four.2)],
      [one,three], [one,three,three], [three,one,four], [one,three,four,four],
      [(0,one.2),three,four], [one,three,(5,four.2)],
      [one,three,(4,four.2.drop 1)], [one,three,(4,four.2 ++ four.2)]] do
    refused (check [2,0] bad) "tally.quorum"
    refused (derive bad) "tally.quorum"
  refused (check [2] all) "tally.combine"
  refused (check [1,0] all) "tally.combine"
  refused (check [3,0] all) "tally.range"
  refused (check [2,1] all) "tally.range"
  refused (verify (digest 1) (digest 2) city 3 keys 3 0 columns [2,0] all) "tally.group"
  refused (verify (digest 1) (digest 2) city 3 keys 3 1 columns.tail [2,0] all) "tally.group"
  refused (verify (digest 1) (digest 2) city (2^64+3) keys 3 1 columns [2,0] all) "encoding.shape"
  for (code,root,shape,index) in [(digest 0,digest 2,city,3), (digest 1,digest 0,city,3),
      (digest 1,digest 2,{city with id := .of "park"},3), (digest 1,digest 2,city,4)] do
    refused (verify code root shape index keys 3 1 columns [2,0] all) "proof.share"
    refused (recover code root shape index keys 3 1 columns all) "proof.share"
  refused (check [2,0] [(1,one.2.reverse),three,four]) "proof.share"
  refused (check [2,0] [one,(3,four.2),four]) "proof.share"
  let [f,last] := one.2 | throw (IO.userError "invalid fixture")
  let replace := fun x => check [2,0] [(1,[x,last]),three,four]
  refused (replace (f.1, f.2.1, scalar 0)) "proof.share"
  for bad in [point 0, point (p-1), point p, zeros 511] do
    refused (replace (bad,f.2)) "suite.element"
    refused (derive [(1,[(bad,f.2),last]),three,four]) "suite.element"
  for bad in [zeros 31, zeros 33, scalar q] do
    refused (replace (f.1,bad,f.2.2)) "suite.element"
    refused (replace (f.1,f.2.1,bad)) "suite.element"
  IO.println "Verified a nonconsecutive 3-of-4 sum quorum, exact columns, group bounds and share transcripts."
