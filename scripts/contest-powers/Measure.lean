import SafeVote.Format2.ContestProof

/-! Public synthetic city fixture from tests/ContestProof.lean. Count only
    the calls made by sealPart, excluding key setup and verification. -/
open SafeVote SafeVote.Format2 SafeVote.Format2.ContestProof SafeVote.Profile

@[extern "sv_power_calls"] opaque powerCalls : BaseIO UInt64

private def city : ContestShape := ⟨.of "city", 3, 2, 3, false, 0⟩
private def budget : ContestRandomness.Budget := ⟨3, 33⟩
private def hb : Digest := ⟨⟨Array.replicate 32 1⟩, by decide⟩
private def seed : Nonce.Seed := ⟨zeros 32, by decide⟩

def main : IO Unit := do
  let key := power g 7
  IO.println "synthetic_total,scalar_group_powers"
  for marks in [[0,0,0], [1,0,0], [2,0,0], [0,1,2]] do
    let start ← powerCalls
    let .ok raw := sealPart city budget hb key seed marks
      | throw (IO.userError "city sealing failed")
    let calls := (← powerCalls) - start
    let .ok () := verify city budget hb key (digest raw) raw
      | throw (IO.userError "city verification failed")
    IO.println s!"{marks.sum},{calls}"
    -- Four lifted ciphertexts use three powers each. The nine selection
    -- branches and four limit branches use four powers each.
    unless calls == 4 * 3 + (9 + 4) * 4 do
      throw (IO.userError "unexpected scalar power count")
