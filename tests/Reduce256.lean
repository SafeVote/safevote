import SafeVote.Profile.Crypto
import SafeVote.Profile.Reduce256

/- Compare the fixed-width path with the original big-endian Nat calculation.
   All inputs are synthetic. Report only a case name and index on failure. -/
open SafeVote.Profile

private def compareReduction (label : String) (input : ByteArray) : IO Unit := do
  let reduced := Reduce256.reduce input
  unless input.size == 32 && reduced.size == 32 && num reduced == num input % q do
    throw (IO.userError s!"reduction mismatch: {label}")

def main : IO Unit := do
  for width in [0, 1, 31, 33, 64] do
    unless (Reduce256.reduce (zeros width)).isEmpty do
      throw (IO.userError s!"accepted input width {width}")

  -- q ends in 0x43 after 31 bytes of 0xff. Construct the entire overflow
  -- interval directly so that leading-zero outputs are checked byte for byte.
  let high : ByteArray := ⟨Array.replicate 31 0xff⟩
  compareReduction "q - 1" (high.push 0x42)
  for r in [:189] do
    let input := high.push (0x43 + r).toUInt8
    compareReduction s!"overflow {r}" input
    unless Reduce256.reduce input == (zeros 31).push r.toUInt8 do
      throw (IO.userError s!"incorrect padded residue at index {r}")

  -- Adding 189 carries through exactly k low bytes at the middle input.
  -- For k = 32 the carry leaves the most significant byte and selects zero.
  for k in [1:33] do
    let boundary := 256^k - 189
    for n in [boundary - 1, boundary, boundary + 1] do
      compareReduction s!"carry length {k}" (fixed 32 n)
  compareReduction "zero" (zeros 32)
  for i in [:32] do
    let single := (zeros i).push 1 ++ zeros (31 - i)
    compareReduction s!"leading zeros {i}" single

  let mut gen := mkStdGen 0x5afe0256
  for i in [:1024] do
    let mut input := ByteArray.emptyWithCapacity 32
    for _ in [:32] do
      let (byte, next) := randNat gen 0 255
      gen := next
      input := input.push byte.toUInt8
    compareReduction s!"random case {i}" input
  IO.println "32-byte reduction passed all 189 overflow residues, carry boundaries and 1024 seeded cases."
