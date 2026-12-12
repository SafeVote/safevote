import SafeVote.Format2.CurveJoint
import SafeVote.Format2.CurveSeal

/-! Local P-384 rehearsal using a fixed public fixture key and ballot context.
    Each reply binds the checked selections to one verified contest part. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def fixture := ContestProof.digest "safevote/curve-review/fixture".toUTF8
private def key := P384.suite.encode (P384.suite.power P384.suite.g 73)

private def answer (line : String) : Profile.Check String := do
  let [mode, id, w, l, bits, hex] := line.splitOn " " | throw "input"
  let some width := w.toNat? | throw "width"
  let some limit := l.toNat? | throw "limit"
  unless (mode == "seal" || mode == "baseline") && width > 0 && width ≤ 1024 &&
      limit > 0 && limit < 2^64 && w == toString width && l == toString limit &&
      bits.length == width && bits.toList.all (fun c => c == '0' || c == '1') &&
      hex.length == 64 do throw "input"
  let some seed := Hash.Sha256.Hex.decode? hex | throw "seed"
  unless Hash.Sha256.Hex.encode seed == hex do throw "seed"
  let some ctx := Nonce.Context.ofBytes? seed fixture.val id | throw "context"
  let shape : ContestShape := ⟨ctx.contest, width, 1, limit, false, 0⟩
  let marks := bits.toList.map fun c => if c == '1' then 1 else 0
  let budget := ContestRandomness.profileBudget
  let raw ← CurveSeal.sealPart shape budget fixture key ctx.seed marks
  let digest := ContestProof.digest raw
  let verify := if mode == "seal" then CurveJoint.verify else CurveParts.verify
  verify shape budget fixture key digest raw
  CurveSeal.checkSelections shape budget fixture key ctx.seed marks raw
  return s!"ok {bits} {Hash.Sha256.Hex.encode digest.val} {raw.size}"

private partial def serve (input output : IO.FS.Stream) : IO Unit := do
  let line ← input.getLine
  if line.isEmpty then return
  match answer line.trimAsciiEnd.toString with
  | .ok msg => output.putStrLn msg
  | .error label => output.putStrLn s!"refuse {label}"
  output.flush
  serve input output

def main : IO Unit := do serve (← IO.getStdin) (← IO.getStdout)
