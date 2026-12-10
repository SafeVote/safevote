import SafeVote.Box.FixedBase
import SafeVote.Box.Seal

/- Compare fixed-base powers with ordinary powers at scalar and modulus
   boundaries, including the fallback for exponents of 2^256 and above.
   Check that both paths produce identical ballots and refusal codes on
   public test inputs. -/
open SafeVote.Profile SafeVote.Box

example : Seal.requestUsing FixedBase.bases = Seal.request := Seal.requestUsing_eq _

def main : IO Unit := do
  let digits := [0, 1, 2, 3, 4, 255, 256, q - 1, q, 2^256 - 1, 2^256, 2^256 + 17]
  let high := (List.range 4).map (fun d => d * 4^127 + 3 * 4^64 + 2 * 4^32 + 1)
  for base in [0, 1, 2, p - 1, p, p + 1, power g 7] do
    let ops := FixedBase.bases base
    for n in digits ++ high do
      unless ops.election n == power base n && ops.generator n == power g n do
        throw (IO.userError "fixed-base arithmetic mismatch")
  for key in [1, power g 7, p] do
    let ops := FixedBase.bases key
    for yes in [false, true] do
      for (nonce, witness, c, v) in [(1, q - 1, 0, 0), (q - 1, 1, q - 1, q - 1),
          (0, 1, 0, 0), (q, 1, 0, 0), (1, 1, q, 0)] do
        let pin := ByteArray.empty
        match prepareUsing pin key ops yes nonce witness ⟨c, v⟩,
              prepare pin key yes nonce witness ⟨c, v⟩ with
        | .ok a, .ok b => unless decide (a = b) do throw (IO.userError "different ballot")
        | .error a, .error b => unless a == b do throw (IO.userError "different refusal")
        | _, _ => throw (IO.userError "different acceptance")
  IO.println "Fixed-base powers, ballots and refusals agree across scalar and modulus boundaries."
