import SafeVote.Profile.FixedBase

/- Compare fixed-base powers with ordinary powers at scalar and modulus
   boundaries, including the fallback for exponents of 2^256 and above. -/
open SafeVote.Profile

def main : IO Unit := do
  let digits := [0, 1, 2, 3, 4, 255, 256, q - 1, q, 2^256 - 1, 2^256, 2^256 + 17]
  let high := (List.range 4).map (fun d => d * 4^127 + 3 * 4^64 + 2 * 4^32 + 1)
  for base in [0, 1, 2, p - 1, p, p + 1, g, power g 7] do
    let pow := FixedBase.powers base
    for n in digits ++ high do
      unless pow n == power base n do
        throw (IO.userError "fixed-base arithmetic mismatch")
  IO.println "Fixed-base powers agree across scalar and modulus boundaries."
