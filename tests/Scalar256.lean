import SafeVote.Profile.Scalar256
import SafeVote.Profile.ScalarAdd
import SafeVote.Profile.ScalarSub
import SafeVote.Profile.ScalarMul

/- Differential checks on synthetic inputs. Compare the whole encoding as well
   as the value, and report only the operation and case index on failure. -/
open SafeVote.Profile

private def expect (label : String) (x : Scalar256) (n : Nat) : IO Unit := do
  unless x.bytes.size == 32 && x.bytes == fixed 32 n && x.val == n &&
      x.isZero == (n == 0) do
    throw (IO.userError s!"scalar mismatch: {label}")

private def encode (label : String) (n : Nat) : IO Scalar256 := do
  if h : n < q then
    let x := Scalar256.ofNat n h
    expect s!"ofNat {label}" x n
    return x
  else
    throw (IO.userError s!"invalid test scalar: {label}")

private def digest (label : String) (n : Nat) : IO Unit := do
  let bytes := fixed 32 n
  if h : bytes.size = 32 then
    expect s!"fromDigest {label}" (Scalar256.fromDigest bytes h) (n % q)
  else
    throw (IO.userError "invalid test digest width")

private def pair (label : String) (a b : Nat) (product := false) : IO Unit := do
  let x ← encode label a
  let y ← encode label b
  expect s!"select 0 {label}" (Scalar256.select 0 x y (by decide)) b
  expect s!"select 1 {label}" (Scalar256.select 1 x y (by decide)) a
  expect s!"add {label}" (x.add y) ((a + b) % q)
  expect s!"sub {label}" (x.sub y) ((a + q - b) % q)
  if product then
    expect s!"mul {label}" (x.mul y) ((a * b) % q)

def main : IO Unit := do
  expect "zero" Scalar256.zero 0
  digest "zero" 0
  digest "largest canonical" (q - 1)
  -- Reducing q yields zero, and even the largest digest leaves 31 zero bytes.
  for i in [:189] do
    digest s!"overflow {i}" (q + i)

  -- (q - 1) + 1 needs modular correction without a width carry.
  -- Adding 189 instead gives the largest 32-byte sum, and 190 wraps it.
  let edges := [0, 1, 2, 188, 189, 190, 255, 256, 2^255, q - 2, q - 1]
  let mut index := 0
  for a in edges do
    for b in edges do
      pair s!"edge {index}" a b
      index := index + 1
  for k in [1:32] do
    let boundary := 256^k
    pair s!"carry {k}" (boundary - 1) 1
    pair s!"borrow {k}" boundary 1

  -- Each product runs the entire 256-bit scan. Check both operand orders,
  -- a single high bit, adjacent byte boundaries and a dense multiplier.
  for a in [0, 1, 255, 256, 2^255] do
    pair s!"product left {index}" a (q - 1) true
    pair s!"product right {index}" (q - 1) a true
    index := index + 1
  pair "square of minus one" (q - 1) (q - 1) true
  pair "product at 2^256" (2^128) (2^128) true

  let mut gen := mkStdGen 0x5afeadd
  for i in [:256] do
    let (a, next) := randNat gen 0 (q - 1)
    let (b, next') := randNat next 0 (q - 1)
    gen := next'
    digest s!"seeded {i}" a
    pair s!"seeded {i}" a b (i < 8)
  IO.println "Scalar256 passed canonical bytes, zero, selection, carry and borrow chains, 256 seeded pairs and 20 products."
