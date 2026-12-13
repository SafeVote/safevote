import SafeVote.Format2.ShuffleLarge

/-! Run the independent three-row TW vector through both verifier entry points.
Check the untrusted-body path even for fields a typed reader would refuse. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def digestOf (b : Bytes) : IO Digest := do
  if size : b.size = 32 then return ⟨b,size⟩
  throw (IO.userError "expected digest")

private def readRows (raw : Bytes) : IO ShuffleTranscript.Rows := do
  let .ok (.array rows) := Cbor.decode ⟨4,1048576⟩ raw | throw (IO.userError "expected matrix")
  rows.mapM fun row => do
    let .array cells := row | throw (IO.userError "expected row")
    cells.mapM fun cell => do
      let .array [.bytes a,.bytes b] := cell | throw (IO.userError "expected ciphertext")
      return (a,b)

private def refusal {α : Type} (label reason : String) (r : Check α) : IO Unit :=
  match r with
  | .ok _ => throw (IO.userError s!"{label}: accepted")
  | .error code => unless code == reason do throw (IO.userError s!"{label}: {code}")

def main : IO Unit := do
  let lines ← IO.Process.run {cmd := "node", args := #["tests/shuffle-transcript-vector.ts"]}
  let some [code,root,unit,input,key,inputRaw,outputRaw,raw,_,_,_] :=
    lines.trimAscii.toString.splitOn "\n" |>.mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "expected independent shuffle vector")
  let c : ShuffleTranscript.Context := ⟨← digestOf code, ← digestOf root, ← digestOf unit,
    0, 1, ← digestOf input, key⟩
  let prior ← readRows inputRaw
  let next ← readRows outputRaw
  let oracle ← IO.ofExcept (ShuffleTranscript.verify c prior next raw)
  let b := oracle.proof
  let run := ShuffleLarge.verify c prior next
  let checked := ShuffleLarge.verifyChecked c prior next b oracle.n oracle.w
    (ShuffleProof.read_ok oracle.decoded).2.2
  let _ ← IO.ofExcept checked
  let _ ← IO.ofExcept (run b)
  let different := {b with sum := scalar ((num b.sum + 1) % q)}
  refusal "altered response, file verifier" "proof.shuffle" (run different)
  refusal "altered response, row verifier" "proof.shuffle"
    (ShuffleTranscript.verify c prior next (ShuffleProof.encode different))
  refusal "reordered output" "proof.shuffle" (ShuffleLarge.verify c prior next.reverse b)
  refusal "other stage" "proof.shuffle" (ShuffleLarge.verify {c with stage := 1} prior next b)
  refusal "scalar outside field" "proof.shuffle" (run {b with challenge := scalar q})
  refusal "scalar width" "proof.shuffle" (run {b with sum := zeros 31})
  refusal "bad proof point" "proof.shuffle" (run {b with chain := b.chain.set 1 (point 0)})
  refusal "short response vector" "proof.shuffle" (run {b with links := b.links.drop 1})
  refusal "bad public key" "proof.shuffle" (ShuffleLarge.verify {c with key := point 1} prior next b)
  refusal "unequal rows" "proof.shuffle" (ShuffleLarge.verify c prior (next.drop 1) b)
  refusal "checked body used for another row count" "proof.shuffle"
    (ShuffleLarge.verifyChecked c (prior.drop 1) (next.drop 1) b oracle.n oracle.w
      (ShuffleProof.read_ok oracle.decoded).2.2)
  let row :: _ := prior | throw (IO.userError "empty test matrix")
  refusal "ragged input" "proof.shuffle" (ShuffleLarge.verify c (prior.set 1 (row.drop 1)) next b)
  refusal "bad coordinate" "proof.shuffle" (ShuffleLarge.verify c
    (prior.set 1 (row.set 0 (point 0,point 1))) next b)
  refusal "over width" "limits.exceeded" (ShuffleLarge.verify c [List.replicate 257 (key,key)] next b)
  refusal "over row count" "limits.exceeded"
    (ShuffleLarge.verify c (List.replicate 50001 row) next b)
  refusal "ordinary cap" "limits.exceeded" (ShuffleTranscript.generatorsFor c 65)
  IO.println "Independent 3×2 shuffle matched both entry points; altered context, equations, encoding and dimensions refused."
