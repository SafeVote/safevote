import SafeVote.Format2.ContestProof

/-! Only for tests/generate-views.ts. The three synthetic ballots have
    distinct, deliberately public seeds. Never use these draws for voting. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def part (name : Cbor.Token) (hex : String) (draw : UInt8) (marks : List Nat) : IO Unit := do
  let some b := Hash.Sha256.Hex.decode? hex | throw (IO.userError "invalid digest")
  if h : b.size = 32 then
    let shape : ContestShape := ⟨name, 2, 1, 1, false, 0⟩
    let seed : Nonce.Seed := ⟨⟨Array.replicate 32 draw⟩, by simp [ByteArray.size]⟩
    match ContestProof.sealPart shape ⟨2,11⟩ ⟨b,h⟩ (power g 7) seed marks with
    | .ok raw => IO.println (Hash.Sha256.Hex.encode raw)
    | .error reason => throw (IO.userError reason)
  else throw (IO.userError "incorrect digest length")

def main (args : List String) : IO Unit := do
  let districts := args.head? == some "--districts"
  let first :: second :: rest := (if districts then args.drop 1 else args)
    | throw (IO.userError "expected two or three ballot hashes")
  let third ← match rest with
    | [] => pure second
    | [third] => pure third
    | _ => throw (IO.userError "expected two or three ballot hashes")
  part (.of "city") first 1 [1,0]
  part (.of "city") second 2 [0,1]
  part (.of "city") third 3 [1,0]
  if districts then
    part (.of "library") first 1 [0,1]
    part (.of "library") second 2 [1,0]
