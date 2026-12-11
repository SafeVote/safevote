import SafeVote.Log.Policy

/-! Public checkpoint text and consistency hashes for the local tile publisher.
A witness authenticates the candidate intake signature separately before signing. -/
namespace SafeVote.Log.WitnessCommand
open SafeVote.Profile (Bytes)

private def decode (raw : String) (limit : Nat) : Except String Bytes := do
  if raw.utf8ByteSize > limit * 2 then throw "limits.exceeded"
  let some bytes := Hash.Sha256.Hex.decode? raw | throw "invalid-wire"
  return bytes

private def checkpoint (raw : String) : Except String Checkpoint := do
  let some c := readCheckpoint (← decode raw 318) | throw Refusal.checkpoint
  return c

private def check (args : List String) : Except String Nat := do
  let previous :: candidate :: siblings := args | throw "invalid-arguments"
  if siblings.length > 63 then throw "limits.exceeded"
  let newer ← checkpoint candidate
  let older ← if previous == "-" then pure ⟨newer.origin,0,emptyHash,[]⟩ else checkpoint previous
  let proof ← siblings.mapM fun raw => do
    let b ← decode raw 32
    if b.size != 32 then throw "invalid-wire"
    return b
  verifyAppend older newer proof
  return newer.size

def run (_ : IO.FS.Stream) (args : List String) : IO UInt32 := do
  match check args with
  | .ok size => IO.println s!"ok {size}"; return 0
  | .error code => IO.println ("refuse " ++ code); return 1

end SafeVote.Log.WitnessCommand
