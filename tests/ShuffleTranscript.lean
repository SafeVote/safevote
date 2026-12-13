import SafeVote.Format2.ShuffleChain
import SafeVote.Format2.ShuffleHash

/-! Replay the independent 3-row, 2-column integer shuffle and compare each
Fiat–Shamir intermediate. Each mutation changes just one authenticated input
or proof field while keeping the original witness and proof otherwise fixed. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private abbrev Rows := List (List (Bytes × Bytes))

private def asDigest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b, h⟩
  throw (IO.userError "expected a 32-byte test digest")

private def arrayOf (v : Cbor.Value) : IO (List Cbor.Value) :=
  match v with
  | .array fields => pure fields
  | _ => throw (IO.userError "expected a CBOR array in the test vector")

private def bytesOf (v : Cbor.Value) : IO Bytes :=
  match v with
  | .bytes b => pure b
  | _ => throw (IO.userError "expected a CBOR byte string in the test vector")

private def arrayFrom (raw : Bytes) : IO (List Cbor.Value) := do
  let .ok v := Cbor.decode ⟨16, 1024 * 1024⟩ raw | throw (IO.userError "invalid vector CBOR")
  arrayOf v

private def readRows (raw : Bytes) : IO Rows := do
  (← arrayFrom raw).mapM fun row => do
    (← arrayOf row).mapM fun pair => do
      let [.bytes a, .bytes b] ← arrayOf pair | throw (IO.userError "invalid ciphertext pair")
      return (a, b)

private def refused {α : Type} (label : String) (r : Check α)
    (wanted := "proof.shuffle") : IO Unit :=
  match r with
  | .error why => unless why == wanted do
      throw (IO.userError s!"{label}: expected {wanted}, got {why}")
  | .ok _ => throw (IO.userError s!"{label}: accepted a changed transcript")

private def testDigest (x : UInt8) : Digest := ⟨⟨Array.replicate 32 x⟩,by simp [ByteArray.size]⟩

private def signedChain : IO Unit := do
  let generated ← IO.Process.run {cmd := "node", args := #["tests/generate-ceremony.ts","--shuffle-chain"]}
  let some fields := generated.trimAscii.toString.splitOn "\n" |>.mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "invalid signed shuffle fixture")
  let raw :: pin :: _ :: _ :: rest := fields | throw (IO.userError "missing definition")
  let (entries,tail) := rest.splitAt 12
  let (bodies,other) := tail.splitAt 12
  let [roll,expected,initial,m0,b0,c0,c1,m1,b1,c2,c3,bad,body,c4,c5] := other
    | throw (IO.userError "missing signed stages")
  let pin ← asDigest pin
  let d ← IO.ofExcept (Definition.read ⟨1,2,2,1,0,17,false⟩ .test pin raw)
  let ceremony ← IO.ofExcept (Ceremony.replay d ⟨12,6⟩ (entries.map fun e => ⟨e,none⟩) bodies)
  let code := ElectionContext.election pin (← asDigest roll) ceremony.digest ceremony.keys
  unless code.val == expected && c2 == c4 && c3 == c5 do throw (IO.userError "changed output")
  let first : OpenRow.Attachment := ⟨m0,b0,#[c0,c1]⟩
  let last : OpenRow.Attachment := ⟨m1,b1,#[c2,c3]⟩
  let changed : OpenRow.Attachment := ⟨bad,body,#[c4,c5]⟩
  let scope : ShuffleChain.Scope := ⟨code,testDigest 2,testDigest 3,ceremony.keys.jointBytes⟩
  let trackers := [testDigest 5,testDigest 6,testDigest 7]
  let prior ← readRows initial
  let run := ShuffleChain.verify d.election.authorities scope trackers
  let result ← IO.ofExcept (run prior [first,last])
  unless result.1.size == 2 do throw (IO.userError "wrong chain length")
  let _ ← IO.ofExcept (MixRow.readSignedStages d.election.authorities code scope.unit trackers
    2 [first,changed])
  refused "prior stage proof with new signature" (run prior [first,changed])
  refused "other input order" (run prior.reverse [first,last])
  refused "stage order" (run prior [last,first]) "tally.input"
  refused "missing signed chunk" (run prior [first,{last with chunks := last.chunks.pop}]) "row.missing"
  refused "reordered signed chunks" (run prior [first,{last with chunks := #[c3,c2]}]) "row.body-digest"
  IO.println "Verified two signed shuffles and rejected a freshly signed proof from the wrong stage."

def main : IO Unit := do
  signedChain
  let generated ← IO.Process.run {cmd := "node", args := #["tests/shuffle-transcript-vector.ts"]}
  let some [code, root, unit, input, key, rawBefore, rawAfter, proof, rawBases, rawBatch, wanted] :=
    generated.trimAscii.toString.splitOn "\n" |>.mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "expected eleven base64 fields from the shuffle vector")
  let ctx : ShuffleTranscript.Context :=
    ⟨← asDigest code, ← asDigest root, ← asDigest unit, 0, 1, ← asDigest input, key⟩
  let before ← readRows rawBefore
  let after ← readRows rawAfter
  let bases ← (← arrayFrom rawBases).mapM bytesOf
  let batch ← (← arrayFrom rawBatch).mapM bytesOf
  unless before.length == 3 && after.length == 3 && before.all (·.length == 2) &&
      after.all (·.length == 2) && bases.length == 4 && batch.length == 3 &&
      batch.all (·.size == 32) && wanted.size == 32 do
    throw (IO.userError "wrong dimensions in the independent shuffle vector")
  let verified ← IO.ofExcept (ShuffleTranscript.verify ctx before after proof)
  unless verified.generators == bases do throw (IO.userError "shuffle generator derivation differs")
  unless verified.batch == batch.map num do throw (IO.userError "shuffle batch scalars differ")
  unless verified.challenge == num wanted do throw (IO.userError "shuffle challenge differs")

  unless ShuffleHash.batchFor ctx bases before after verified.proof == batch.map num do
    throw (IO.userError "streamed shuffle batch scalars differ from the independent vector")
  unless ShuffleHash.challengeFor ctx bases before after verified.proof verified.commitments == num wanted do
    throw (IO.userError "streamed shuffle challenge differs from the independent vector")

  let checkCtx := fun label (c : ShuffleTranscript.Context) =>
    refused label (ShuffleTranscript.verify c before after proof)
  checkCtx "stage" {ctx with stage := 1}
  checkCtx "election code" {ctx with code := ctx.root}
  checkCtx "canvass root" {ctx with root := ctx.unit}
  checkCtx "mix unit" {ctx with unit := ctx.input}
  checkCtx "mixing guardian" {ctx with mixer := 2}
  checkCtx "input digest" {ctx with input := ctx.code}
  checkCtx "election key" {ctx with key := point g}

  let [r0, r1, r2] := after | throw (IO.userError "expected three output rows")
  let [a, b] := r0 | throw (IO.userError "expected two columns")
  unless a.1 != b.1 do throw (IO.userError "expected distinct ciphertext pads")
  refused "one output pad" (ShuffleTranscript.verify ctx before [[(b.1, a.2), b], r1, r2] proof)
  refused "swapped output rows" (ShuffleTranscript.verify ctx before [r1, r0, r2] proof)

  let fields ← arrayFrom proof
  let [_, _, _, .bytes sum, _, _, .array columns, _, _] := fields
    | throw (IO.userError "unexpected shape of the reference proof")
  let checkFields := fun label fs => refused label
    (ShuffleTranscript.verify ctx before after (Cbor.encode (.array fs)))
  checkFields "changed sum response" (fields.set 3 (.bytes (scalar ((num sum + 1) % q))))
  checkFields "missing proof field" fields.dropLast
  refused "extra proof field"
    (ShuffleTranscript.verify ctx before after (Cbor.encode (.array (fields ++ [.bytes sum]))))
    "limits.exceeded"
  checkFields "missing column response" (fields.set 6 (.array columns.dropLast))
  refused "extra column response"
    (ShuffleTranscript.verify ctx before after
      (Cbor.encode (.array (fields.set 6 (.array (columns ++ [.bytes sum])))))) "limits.exceeded"
  checkFields "out-of-range scalar" (fields.set 3 (.bytes (scalar q)))
  checkFields "overlong scalar" (fields.set 3 (.bytes ((zeros 1) ++ sum)))
  IO.println "Integer shuffle generators, batch and challenge agree. Context, row and proof mutations refused."
