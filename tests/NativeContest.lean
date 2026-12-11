import SafeVote.Format2.ContestProof

/-! One synthetic sealing call per process for the native arithmetic probes.
    Only the marks vary. Never reuse a seed or cast these public test draws. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

def main (args : List String) : IO UInt32 := do
  let marks ← match args with
    | ["empty"] => pure [0, 0]
    | ["left"] => pure [1, 0]
    | ["right"] => pure [0, 1]
    | ["overvote"] => pure [1, 1]
    | _ => return 2
  let shape : ContestShape := ⟨.of "city", 2, 1, 1, false, 0⟩
  let seed : Nonce.Seed := ⟨⟨Array.replicate 32 1⟩, by simp [ByteArray.size]⟩
  let ballot : Digest := ⟨⟨Array.replicate 32 2⟩, by simp [ByteArray.size]⟩
  match ContestProof.sealPart shape ⟨2, 17⟩ ballot (power g 7) seed marks with
  | .ok raw =>
    IO.println (Hash.Sha256.Hex.encode raw)
    return 0
  | .error reason =>
    IO.println s!"refuse {reason}"
    return 1
