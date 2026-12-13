import SafeVote.Format2.ShuffleFile
import SafeVote.Format2.OpenTallyWire

/-! Compare decoded proofs from a retained signed election. A separate file
    places one nonidentity group element and one nonzero scalar across the two
    1 MiB boundaries. Only the test producer has the complete file. -/
open SafeVote SafeVote.Format2 SafeVote.Profile ShuffleTransport

private def chunks (file : Bytes) : List Chunk :=
  (List.range (chunkCount file.size)).map fun i =>
    ⟨i, file.extract (i*chunkBytes) ((i+1)*chunkBytes)⟩

private def root (xs : List Chunk) : Digest :=
  ⟨Log.mth (xs.map Chunk.bytes), Log.root_size (by simp [Log.leafHash, Log.sha_size])⟩

private def next : StateM (List Chunk × Nat) (Option Chunk) := fun (xs, reads) =>
  (xs.head?, xs.tail, reads + 1)

private def parse (n w : Nat) (pin : Digest) (xs : List Chunk) :
    Check ShuffleProof.Body × (List Chunk × Nat) :=
  (ShuffleFile.read n w pin next).run.run (xs,0)

private def accepted (n w : Nat) (file : Bytes) : IO ShuffleProof.Body := do
  let xs := chunks file
  let (result, remaining, reads) := parse n w (root xs) xs
  let body ← IO.ofExcept result
  unless remaining.isEmpty && reads == xs.length+1 && ShuffleProof.encode body == file do
    throw (IO.userError "decoded fields or read count differed")
  return body

private def refused (label code : String) (answer : Check ShuffleProof.Body) : IO Unit :=
  match answer with
  | .ok _ => throw (IO.userError s!"{label}: accepted")
  | .error why => unless why == code do throw (IO.userError s!"{label}: {why}")

private def digest (s : String) : IO Digest := do
  let some b := Hash.Sha256.Hex.decode? s | throw (IO.userError "bad hex")
  if h : b.size = 32 then return ⟨b,h⟩ else throw (IO.userError "bad pin")

private def signedProofs : IO Unit := do
  let pin ← digest "02b227a5ce6e8dca75fc544e37f2b6b8638f2f5b9efe01c9e52b8d4c71e90bb0"
  let code ← digest "d36f29134538a021e3c1648348ccf7bf34b244934fdbcd3a4f31d47ddf7da8b6"
  let file ← IO.FS.readBinFile "tests/fixtures/wire-open-counts/write-in.svu"
  let ⟨record, verified⟩ ← IO.ofExcept (OpenTallyWire.read pin code file)
  let mut checked := 0
  for unit in record.units, plan in verified.tally.plan do
    let some row := plan.initial.head? | throw (IO.userError "missing signed input")
    for stage in unit.stages do
      let .ok mix := MixRow.codec.decode ⟨16,headerLimit⟩ stage.body | throw (IO.userError "stage body")
      let compat ← IO.ofExcept (ShuffleProof.read plan.initial.length row.length mix.proof.val)
      let parsed ← accepted plan.initial.length row.length mix.proof.val
      unless ShuffleProof.encode compat == ShuffleProof.encode parsed do
        throw (IO.userError "signed proof readers disagreed")
      checked := checked+1
  unless checked > 0 do throw (IO.userError "signed stage fixture empty")
  IO.println s!"{checked} signed stage proofs matched the existing reader."

private def splitFields : IO Unit := do
  let n := 2000
  let points := List.replicate n (point 1)
  let scalars := List.replicate n (scalar 0)
  let across := point g
  let number := scalar (q-1)
  let body : ShuffleProof.Body := ⟨points,points.set 36 across,scalar 1,scalar 2,scalar 3,scalar 4,
    [scalar 5,scalar 6,scalar 7,scalar 8,scalar 9],scalars.set 1083 number,scalars⟩
  let file := ShuffleProof.encode body
  let xs := chunks file
  let [a,b,c] := xs | throw (IO.userError "expected three chunks")
  -- The first cut is 26 bytes into chain[36]; the second is 11 bytes into links[1083].
  let parsed ← accepted n 5 file
  unless parsed.chain[36]? == some across && parsed.links[1083]? == some number do
    throw (IO.userError "wrong split fields")
  refused "unchanged v1 cap" "limits.exceeded" (ShuffleProof.read n 5 file)
  let pin := root xs
  refused "missing chunk" "invalid-wire" (parse n 5 pin [a,c]).1
  refused "reordered chunk" "invalid-wire" (parse n 5 pin [b,a,c]).1
  refused "trailing chunk" "invalid-wire" (parse n 5 pin (xs ++ [⟨3,.empty⟩])).1
  refused "substituted root" "row.body-digest" (parse n 5 (root []) xs).1
  for (label, bytes) in [
      ("invalid point", ShuffleProof.encode {body with chain := points.set 36 (point (p-1))}),
      ("scalar equal to q", ShuffleProof.encode {body with links := scalars.set 1083 (scalar q)}),
      ("invalid array header", file.set! 0 0x9f)] do
    let wrong := chunks bytes
    refused label "proof.shuffle" (parse n 5 (root wrong) wrong).1
  for (rows,width,reason) in [(0,1,"invalid-arguments"),(1,0,"invalid-arguments"),
      (50001,1,"limits.exceeded"),(1,257,"limits.exceeded")] do
    let (answer,_,reads) := parse rows width pin xs
    refused "dimension bound" reason answer
    unless reads == 0 do throw (IO.userError "read chunk before dimensions")
  IO.println "Split group element and scalar, malformed fields, bounds and commitment checks passed."

private def county (n w : Nat) : IO Unit := do
  let points := List.replicate n (point 1)
  let scalars := List.replicate n (scalar 0)
  let body : ShuffleProof.Body := ⟨points,points,scalar 1,scalar 2,scalar 3,scalar 4,
    List.replicate w (scalar 5),scalars,scalars⟩
  let file := ShuffleProof.encode body
  let _ ← accepted n w file
  IO.println s!"{n} rows × {w} columns: {file.size} canonical bytes decoded and checked."

def main (args : List String) : IO Unit := do
  signedProofs
  splitFields
  if args == ["--county"] then
    county 48898 5
    county 50000 256
  else unless args.isEmpty do throw (IO.userError "expected only --county")
