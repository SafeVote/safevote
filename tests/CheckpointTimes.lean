import SafeVote.Log.Times

/-! Confirm the signed POSIX seconds on two separate witnessed checkpoints.
    Only counted lines under the pinned keys can supply reported times. -/
open SafeVote SafeVote.Log SafeVote.Profile

private def expect (trust : CheckpointTrust) (note : Bytes) (intake : Nat) : IO Unit := do
  match signed : trust.verify note with
  | .error reason => throw (IO.userError reason)
  | .ok v =>
    let times := trust.times note v signed
    let [w] := times.witnesses | throw (IO.userError "unexpected witness list")
    unless times.intakeSignedAt == intake && w.index == 0 &&
        w.name == "witness.example/review".toUTF8 && w.signedAt == intake + 1 do
      throw (IO.userError "wrong authenticated times")

private def encode (n : Note) : IO Bytes := do
  let some bytes := printNote n | throw (IO.userError "bad note")
  return bytes

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/lock.txt"
  let [intake, witness, note, later] ← (lines.toList.drop 4 |>.take 4).mapM fun s => do
    let some raw := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure raw
    | throw (IO.userError "bad fixture fields")
  let trust : CheckpointTrust :=
    ⟨"log.example/lock".toUTF8, intake, [("witness.example/review".toUTF8, witness)], 1⟩
  expect trust note 1800000000
  expect trust later 1800000010
  let some n := readNote note | throw (IO.userError "bad fixture note")
  let [intakeLine, w] := n.lines | throw (IO.userError "bad fixture lines")
  -- A same-name line under an unknown key comes first, claiming a different time.
  let changed := w.signature.set! 7 0
  let other := { w with id := w.id.set! 0 (w.id[0]! ^^^ 1), signature := changed }
  expect trust (← encode ⟨n.text, [other, w, intakeLine]⟩) 1800000000
  -- Editing the counted line's time without resigning must stop verification.
  let damaged ← encode ⟨n.text, [intakeLine, { w with signature := changed }]⟩
  let .error "log.signature" := trust.verify damaged
    | throw (IO.userError "altered timestamp was not refused as a bad signature")
