import SafeVote.Format2.ShuffleCommitments

/-! Full-width response arithmetic against two independent computations, one in
    the group and one using the fixtures' known discrete logarithms. -/
open SafeVote Profile Format2 Cbor

private def bytes : Value → Check Bytes
  | .bytes b => pure b
  | _ => throw "expected fixture bytes"

private def list {α} (f : Value → Check α) : Value → Check (List α)
  | .array xs => xs.mapM f
  | _ => throw "expected fixture list"

private def ciphertext : Value → Check (Bytes × Bytes)
  | .array [.bytes a,.bytes b] => pure (a,b)
  | _ => throw "expected fixture pair"

private def demand (result : Check Value) : Check Unit := do
  match result with
  | .error "proof.shuffle" => pure ()
  | .error e => throw s!"unexpected refusal {e}"
  | .ok _ => throw "accepted malformed dimensions"

private def test (raw : Bytes) : Check Unit := do
  let .ok (.array [iv,ov,.bytes key,hv,body,uv,expected]) := Cbor.decode ⟨16,1048576⟩ raw
    | throw "invalid fixture"
  let input ← list (list ciphertext) iv
  let output ← list (list ciphertext) ov
  let generators ← list bytes hv
  let batch := (← list bytes uv).map num
  let first :: others := input | throw "empty fixture"
  let width := first.length
  let proof ← ShuffleProof.read input.length width (Cbor.encode body)
  let f := ShuffleCommitments.reconstruct
  let actual ← f input output key generators proof batch
  require (Cbor.encode actual == Cbor.encode expected) "incorrect reconstructed commitments"
  let .array [.bytes a,.bytes b,.bytes c,.array pairs,.array links] := actual
    | throw "incorrect transcript shape"
  require ([a,b,c].all (·.size == 512) && pairs.length == width && links.length == input.length)
    "incorrect commitment dimensions"
  let shape := fun i o h p u => demand (f i o key h p u)
  shape [] [] generators proof batch
  shape ([] :: others) output generators proof batch
  shape (first.dropLast :: others) output generators proof batch
  shape input output.dropLast generators proof batch
  shape input (first.dropLast :: output.tail) generators proof batch
  shape input (output ++ [first]) generators proof batch
  shape input output generators.tail proof batch
  shape input output (generators ++ [key]) proof batch
  shape input output generators proof batch.tail
  shape input output generators proof (batch ++ [0])
  for p in [{proof with permutation := proof.permutation.tail}, {proof with chain := proof.chain ++ [key]},
      {proof with links := proof.links.tail}, {proof with permuted := proof.permuted ++ [scalar 0]},
      {proof with columns := proof.columns.tail}, {proof with columns := proof.columns ++ [scalar 0]}] do
    shape input output generators p batch
  shape input output generators {proof with challenge := .empty} batch
  shape input output generators proof (q :: batch.tail)
  demand (f input output (.empty) generators proof batch)
  let invalid := ((ByteArray.empty, key) :: first.tail) :: others
  shape invalid output generators proof batch
  shape input invalid generators proof batch

def main : IO Unit := do
  let generated ← IO.Process.run {cmd := "node", args := #["tests/shuffle-commitment-vectors.ts"]}
  let lines := generated.trimAscii.toString.splitOn "\n"
  unless lines.length == 3 do throw (IO.userError "missing shuffle fixtures")
  for line in lines do
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid base64")
    if let .error error := test raw then throw (IO.userError error)
  IO.println "Integer TW commitments matched both oracles on full-width, zero-batch and zero-challenge fixtures."
