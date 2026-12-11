import SafeVote.Profile.ScalarSelect

/- Check index selection against Nat equality. Use the complete
   canonical encodings so partial masks and lost leading zeros are visible. -/
open SafeVote.Profile

private def scalar (n : Nat) : IO Scalar256 := do
  if h : n < q then
    return Scalar256.ofNat n h
  else
    throw (IO.userError "invalid selector test operand")

private def check (i j : Nat) (x y : Scalar256) : IO Unit := do
  let a := i.toUInt64
  let b := j.toUInt64
  unless a.toNat == i && b.toNat == j do
    throw (IO.userError "invalid selector test index")
  unless (Scalar256.selectEq a b x y).bytes == (if i = j then x.bytes else y.bytes) do
    throw (IO.userError s!"selectEq mismatch at {i}, {j}")

def main : IO Unit := do
  let zero := Scalar256.zero
  let high ← scalar (q - 1)
  -- Include small branch indices and values equal only in their low word.
  let edges := [0, 1, 2, 255, 256, 2^32 - 1, 2^32, 2^63 - 1, 2^63, 2^63 + 1, 2^64 - 1]
  for i in edges do
    for j in edges do
      check i j zero high
      check i j high zero

  -- Test each differing bit alone and together with every lower bit,
  -- in both operand orders.
  for k in [:64] do
    let bit := 2^k
    check 0 bit zero high
    check bit 0 zero high
    check (bit - 1) bit high zero
    check bit (bit - 1) high zero

  let mut gen := mkStdGen 0x5afee9
  for _ in [:256] do
    let (i, g₁) := randNat gen 0 (2^64 - 1)
    let (j, g₂) := randNat g₁ 0 (2^64 - 1)
    let (a, g₃) := randNat g₂ 0 (q - 1)
    let (b, g₄) := randNat g₃ 0 (q - 1)
    gen := g₄
    let x ← scalar a
    let y ← scalar b
    check i j x y
    check j i x y
    check i i x y
  IO.println "Scalar equality selection passed unsigned boundaries, all 64 bit positions and 256 seeded pairs."
