import SafeVote.Format2.ContestRandomness

/- Synthetic inputs. Compare both 32-byte fields without printing nonce material. -/
open SafeVote SafeVote.Format2 SafeVote.Format2.Nonce SafeVote.Format2.SimulationScan

private def encoded (p : Pair) := (p.1.bytes, p.2.bytes)

-- Enumerate the public labels independently of the draw and the scan.
private def labels (ctx : Context) (bound : Nat) (c v : UInt64 → Use) : List Pair :=
  (List.range (bound + 1)).map fun i =>
    (derive .int4096 ctx (c i.toUInt64), derive .int4096 ctx (v i.toUInt64))

private def checkDraws (ctx : Context) : IO Unit := do
  let shape : ContestShape := ⟨.of "city", 2, 2, 2, false, 0⟩
  let limitLabels := (labels ctx 2 .limC .limV).map encoded
  -- Every column and the aggregate visit every mark. The full raw list
  -- must keep the same labels even at the current honest position.
  for marks in [[0, 0], [1, 0], [2, 0], [0, 1], [0, 2]] do
    let some plan := ContestRandomness.prepare .int4096 ctx shape ⟨2, 23⟩ marks
      | throw (IO.userError "valid simulation plan refused")
    for (draw, i) in plan.columns.zipIdx do
      let expected := labels ctx 2 (.selC i.toUInt64) (.selV i.toUInt64)
      unless draw.raw.map encoded == expected.map encoded do
        throw (IO.userError "selection labels changed")
    let some limit := plan.limit | throw (IO.userError "missing limit draw")
    unless limit.raw.map encoded == limitLabels do throw (IO.userError "limit labels changed")

private def checkMasks (ctx : Context) (bound : Nat) : IO Unit := do
  let raw := labels ctx bound .limC .limV
  let original := raw.map encoded
  let high := Profile.Scalar256.ofNat (Profile.q - 1) (by rw [Profile.q_value]; decide)
  let zero := Profile.Scalar256.zero
  let changed : Pair := (zero, zero)
  for mark in [:bound + 1] do
    let some (c, v) := original[mark]? | throw (IO.userError "missing candidate")
    if c == zero.bytes || v == zero.bytes then throw (IO.userError "unchanged fixture field")
    let altered := raw.set mark changed
    -- The first pass inserts the commitment placeholder. The second
    -- inserts the final answer into the very same raw list.
    for honest in [(zero, high), (high, zero)] do
      let expected := original.set mark (encoded honest)
      unless (scan raw mark honest).map encoded == expected do
        throw (IO.userError "wrong simulation branch")
      unless (scan altered mark honest).map encoded == expected do
        throw (IO.userError "honest branch candidate affected output")

def main : IO Unit := do
  let some ctx := Context.ofBytes? (Profile.zeros 32) ⟨Array.replicate 32 1⟩ "city"
    | throw (IO.userError "invalid simulation context")
  checkDraws ctx
  for bound in [0, 1, 2, 9, 10, 31, 32, 63, 64, 256] do checkMasks ctx bound
  IO.println "Full simulation labels and both masked passes matched at every tested position."
