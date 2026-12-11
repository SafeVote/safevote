import SafeVote.Format2.CeremonyKeys

/-! Synthetic §9.2 matrices. Python evaluated each guardian polynomial over
    its public test exponents, multiplied pow(g, P_i(j), p) over the rows
    and hashed each 512-byte result with hashlib.sha256. -/
open SafeVote.Format2 SafeVote.Format2.CeremonyKeys SafeVote.Profile

private def row (xs : List Nat) : List Bytes := xs.map fun x => point (power g x)

private def streamed (n k cap : UInt64) (rows : Matrix) : Check ElectionContext.Keys := do
  let acc ← Accumulator.start n k cap
  (rows.foldl Accumulator.push acc).finish

private def unwrap {α} : Check α → IO α
  | .ok a => pure a
  | .error reason => throw (IO.userError reason)

private def refused {α} (result : Check α) (reason : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {reason}")
  | .error e => unless e == reason do throw (IO.userError s!"expected {reason}, got {e}")

def main : IO Unit := do
  let matrix := [[1,2,3], [2,1,2], [4,0,1], [3,4,5]].map row
  let d ← unwrap (derive 4 3 12 matrix)
  let encoded := d.keys.jointBytes :: d.keys.shareBytes
  let keys ← unwrap (streamed 4 3 12 matrix)
  unless keys.jointBytes :: keys.shareBytes == encoded do
    throw (IO.userError "incremental replay changed the joint or ordered share keys")
  unless encoded == row [10,28,68,130,214] &&
      encoded.map (fun b => Hash.Sha256.Hex.encode (sha b)) == [
        "80e5c61385e3c2d50530da541c067f3cfe896300bdb424afdc51fa8f9841277c",
        "99d7705f536206b370517bdc4aff52456ca00ded209ff4c8047ef735fe606131",
        "8d8b6884c35bebc2c29d197c6a8bec1569860194f1e61cd7919198b7d9042d98",
        "7b42f20ac80f86f50a250ce500f2c48f5c6a8214aa4835b9555e2e6d290e1057",
        "27e06f21092c47e83415e38912470f78be2bb07ec28870c4a366318bdb92eb68"] do
    throw (IO.userError "wrong joint key or ordered share keys")
  -- Commutativity cannot enforce guardian row order. The signed reader must.
  let rev ← unwrap (derive 4 3 12 matrix.reverse)
  unless rev.keys.shareBytes == d.keys.shareBytes do throw (IO.userError "row aggregation")
  let changed ← unwrap (derive 4 3 12 (matrix.set 3 (row [3,4,6])))
  unless changed.keys.joint == d.keys.joint && changed.keys.shares != d.keys.shares do
    throw (IO.userError "ignored a nonconstant commitment")
  -- The sum polynomial is 7 + 3x from tests/ElectionContext.lean.
  let linear ← unwrap (derive 3 2 6 ([[1,1], [2,1], [4,1]].map row))
  unless linear.keys.jointBytes :: linear.keys.shareBytes == row [7,10,13,16] do
    throw (IO.userError "wrong linear replay")
  let identity ← unwrap (derive 2 2 4 [row [1,1], row [1,q-3]])
  unless identity.keys.shareBytes == row [0,q-2] do throw (IO.userError "identity share")
  refused (derive 2 2 4 [row [1,1], row [q-1,1]]) "ceremony.incomplete"
  refused (derive 4 3 11 matrix) "limits.exceeded"
  refused (derive 0xffffffffffffffff 2 0xffffffffffffffff []) "limits.exceeded"
  for k in [0,1,5] do
    refused (derive 4 k 12 matrix) "definition.invalid"
  for bad in [matrix.tail, matrix ++ [row [1,2,3]], matrix.set 1 [],
      matrix.set 3 (row [3,4]), matrix.set 2 (row [3,4,5,6])] do
    refused (derive 4 3 12 bad) "ceremony.incomplete"
  for bad in [point 0, point p, point (p-1), zeros 511, zeros 1 ++ point g] do
    refused (derive 4 3 12 (matrix.set 3 [point g,point g,bad])) "suite.element"
  -- A bad first cell cannot hide a missing, extra or malformed later row.
  let badFirst := matrix.set 0 [point 0, point g, point g]
  refused (streamed 4 3 12 badFirst) "suite.element"
  for malformed in [badFirst.take 3, badFirst ++ [[]], badFirst.set 3 []] do
    refused (streamed 4 3 12 malformed) "ceremony.incomplete"
  refused (streamed 4 3 11 []) "limits.exceeded"
  refused (streamed 4 5 0 []) "definition.invalid"
  IO.println "Ceremony replay matched the joint and ordered share keys, limits and refusals."
