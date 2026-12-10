import SafeVote.Sig.Keccak

open SafeVote.Sig.Keccak

def main : IO Unit := do
  let bytes : Bytes := ⟨(List.range 545).toArray.map (fun n => (n * 31 + 7).toUInt8)⟩
  let mut state := Shake256.empty
  for i in [:bytes.size] do
    state := state.update (bytes.extract i (i+1))
    if [0,1,133,134,135,136,137,268,269,270,271,272,406,407,408,543,544].contains i then
      unless state.finish 48 == shake256 (bytes.extract 0 (i+1)) 48 do
        throw (IO.userError s!"SHAKE256 byte prefix {i+1}")
  let expected := shake256 bytes 192
  for i in [0,1,2,64,134,135,136,137,270,271,272,273,407,408,409,544,545] do
    let start := Shake256.empty.update (bytes.extract 0 i)
    let endState := (start.update .empty).update (bytes.extract i bytes.size)
    unless start.finish 48 == shake256 (bytes.extract 0 i) 48 &&
        endState.finish 192 == expected && endState.finish 48 == expected.extract 0 48 do
      throw (IO.userError s!"SHAKE256 split at {i}")
  IO.println "Incremental SHAKE256 matched one-shot prefixes across padding and rate boundaries."
