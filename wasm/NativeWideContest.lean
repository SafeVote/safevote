import SafeVote.Format2.ContestProof

/-! Synthetic native routing fixture. Four selections among twelve candidates
    exercise the five-branch aggregate proof. Never cast these public draws. -/

open SafeVote SafeVote.Format2 SafeVote.Profile

def main (args : List String) : IO UInt32 := do
  let shape : ContestShape := ⟨.of "council", 12, 1, 4, false, 0⟩
  let budget := ContestRandomness.profileBudget
  let ballot : Digest := ⟨⟨Array.replicate 32 3⟩, by simp [ByteArray.size]⟩
  let key := power g 7
  match args with
  | ["seal"] =>
    let seed : Nonce.Seed := ⟨⟨Array.replicate 32 4⟩, by simp [ByteArray.size]⟩
    let marks := [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1]
    let .ok raw := ContestProof.sealPart shape budget ballot key seed marks | return 1
    (← IO.getStdout).write raw
    return 0
  | ["verify", path] =>
    let raw ← IO.FS.readBinFile path
    let .ok () := ContestProof.verify shape budget ballot key (ContestProof.digest raw) raw
      | return 1
    return 0
  | _ => return 2
