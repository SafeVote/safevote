import SafeVote.Format2.TestShuffle

/-! Compare every ciphertext coordinate and the entire proof to a separately
implemented public-input fixture. Cover all rehearsal sizes. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def digest (byte : UInt8) : Digest := ⟨⟨Array.replicate 32 byte⟩,by simp [ByteArray.size]⟩

private def key := power g 7
private def ctx : ShuffleTranscript.Context :=
  ⟨digest 1, digest 2, digest 3, 0, 1, digest 4, point key⟩

private def rows (n : Nat) : ShuffleTranscript.Rows :=
  (List.range n).map fun i => [0,1].map fun j =>
    ShuffleOpening.encode (int4096.lifted key (3*i+j+1) (if i%2 == j then 1 else 0))

private def refuse {α : Type} (call : Check α) (reason : String) : IO Unit :=
  match call with
  | .error code => unless code == reason do throw (IO.userError s!"expected {reason}, got {code}")
  | .ok _ => throw (IO.userError s!"expected {reason}, got success")

def main : IO Unit := do
  let reference ← IO.Process.run {cmd := "node",args := #["tests/test_shuffle_producer.ts"]}
  let some answers := reference.trimAscii.toString.splitOn "\n" |>.mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "reference output is not base64")
  unless answers.length == 6 do throw (IO.userError "expected two answers for each of three sizes")
  for (seed,k) in ([1,5,3] : List UInt8).zipIdx do
    let prior := rows (k + 1)
    let stage ← IO.ofExcept (TestShuffle.prove ctx prior (digest seed))
    let output := join (stage.output.flatMap fun row => row.flatMap fun (a,b) => [a,b])
    unless output == answers[2*k]! && stage.proof == answers[2*k+1]! do
      throw (IO.userError s!"independent shuffle disagreed at {k+1} rows")
    refuse (ShuffleTranscript.verify {ctx with stage := 1} prior stage.output stage.proof) "proof.shuffle"
  refuse (TestShuffle.prove ctx [] (digest 5)) "class.unsupported"
  refuse (TestShuffle.prove ctx (rows 4) (digest 5)) "class.unsupported"
  refuse (TestShuffle.prove ctx ((rows 1).map List.tail) (digest 5)) "class.unsupported"
  IO.println "One, two and three rows matched the independent ciphertexts and complete proofs."
