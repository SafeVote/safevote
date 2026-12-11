import SafeVote.Format2.TestCheckpoint

/-! Exercise individual timed responses from the signed lock fixture before
    putting them together. All identifiers and keys are public test data. -/
open SafeVote SafeVote.Profile SafeVote.Log SafeVote.Format2.TestCheckpoint

private def frame (b : Bytes) : Bytes := bigEndian 4 b.size ++ b

private def signer (name key : Bytes) (time : Nat) : Bytes :=
  frame name ++ frame key ++ frame (bigEndian 8 time)

private def part (header : Bytes) (index : Nat) (sig : Bytes) : Bytes :=
  header ++ bigEndian 4 index ++ frame sig

private def expect (wire : Bytes) (reason := "") : IO Unit := do
  match checkPart wire with
  | .ok reply =>
    unless reason.isEmpty && reply == "{\"verified\":true}" do
      throw (IO.userError s!"unexpected success {reply}, expected '{reason}'")
  | .error e => unless e == reason do throw (IO.userError s!"got {e}, expected '{reason}'")

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/lock.txt"
  let [intakeKey, witnessKey, raw] ← (lines.toList.drop 4 |>.take 3).mapM fun s => do
    let some b := readBase64 s.toUTF8 | throw (IO.userError "bad encoding")
    pure b
    | throw (IO.userError "missing keys or checkpoint")
  let some n := readNote raw | throw (IO.userError "invalid note")
  let [a,b] := n.lines | throw (IO.userError "expected two lines")
  let log := signer a.name intakeKey 1800000000
  let witness := signer b.name witnessKey 1800000001
  let start := frame n.text ++ bigEndian 4 2
  let header := start ++ log ++ witness
  let x := a.signature.extract 8 a.signature.size
  let y := b.signature.extract 8 b.signature.size
  let .ok _ := check false header | throw (IO.userError "prepare refused")
  expect (part header 0 x)
  expect (part header 1 y)
  let .ok result := check true (header ++ frame x ++ frame y)
    | throw (IO.userError "completed note refused")
  unless result.toUTF8 == "{\"note\":\"".toUTF8 ++ base64 raw ++ "\"}".toUTF8 do
    throw (IO.userError "completed note differs from fixture")
  expect (part header 1 x) "log.signature"
  expect (part header 0 y) "log.signature"
  expect (part header 1 (y.set! 0 (y[0]! ^^^ 1))) "log.signature"
  expect (part header 1 (y.set! (y.size-1) (y[y.size-1]! ^^^ 1))) "log.signature"
  expect (part (start ++ log ++ signer b.name witnessKey 1800000002) 1 y) "log.signature"
  expect (part (start ++ log ++ signer "other.example".toUTF8 witnessKey 1800000001) 1 y)
    "log.signature"
  let some c := readCheckpoint n.text | throw (IO.userError "bad checkpoint")
  let some changed := printCheckpoint {c with size := c.size + 1}
    | throw (IO.userError "bad replacement checkpoint")
  expect (part (frame changed ++ bigEndian 4 2 ++ log ++ witness) 1 y) "log.signature"
  -- An unrelated time does not enter the selected signature. The full
  -- roster still has to be valid, including the unselected participants.
  expect (part (start ++ log ++ signer b.name witnessKey 0) 0 x)
  expect (part (start ++ log ++ signer b.name intakeKey 0) 0 x) "definition.invalid"
  expect (part (start ++ witness ++ log) 0 y) "log.origin"
  expect (part (start ++ log ++ signer b.name witnessKey (2^53)) 0 x) "invalid-wire"
  expect (part header 2 y) "invalid-wire"
  expect (part header (2^32-1) y) "invalid-wire"
  expect header "invalid-wire"
  expect (part header 1 (y.extract 1 y.size)) "invalid-wire"
  expect (part header 1 (y.push 0)) "limits.exceeded"
  expect ((part header 1 y).push 0) "invalid-wire"
  let limit : Bytes := ⟨Array.replicate partLimit 0⟩
  expect limit "invalid-wire"
  expect (limit.push 0) "limits.exceeded"
  IO.println "Checked both timed checkpoint responses and refused invalid roster, signature and framing."
