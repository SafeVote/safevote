import SafeVote.Format2.TallyLog

open SafeVote SafeVote.Format2 SafeVote.Format2.TallyLog SafeVote.Cbor

def main : IO Unit := do
  let a : Token := .of "a"
  let b : Token := .of "b"
  let c : Token := .of "c"
  for valid in [[a,b],[b,a]] do
    let .ok _ := coverage [a,b] valid | throw (IO.userError "valid contest order refused")
  for invalid in [[],[a],[a,a],[b,b],[a,b,a],[a,c],[a,b,c]] do
    let .error "tally.rows" := coverage [a,b] invalid
      | throw (IO.userError "missing, repeated or unknown contest")
  let blob : Row := ⟨"row".toUTF8,"body".toUTF8⟩
  unless fits ⟨.empty,List.replicate 256 blob⟩ &&
      !fits ⟨.empty,List.replicate 257 blob⟩ &&
      !fits ⟨Profile.zeros (Log.maxNoteBytes+1),[]⟩ do
    throw (IO.userError "tally suffix bound")
  let start := Sig.Keccak.Shake256.empty.update "start".toUTF8
  let result := (advance (advance start blob) blob).finish 48
  unless result == Sig.Keccak.shake256 "startrowbodyrowbody".toUTF8 48 do
    throw (IO.userError "incorrect row/body order")
  IO.println "Tally coverage allows reordering and refuses duplicate, missing and undeclared contests."
