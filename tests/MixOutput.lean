import SafeVote.Format2.MixOutput

open SafeVote SafeVote.Cbor SafeVote.Profile SafeVote.Format2

private def packet (rows : ShuffleTranscript.Rows) : Bytes :=
  encode (.array (rows.map fun row => .array (row.map fun (a,b) => ContestProof.pair a b)))

private def pin (raw : Bytes) : Digest := ⟨sha raw, Log.sha_size _⟩
private def pop : StateM (List Bytes) (Option Bytes) := fun xs => (xs.head?, xs.tail)

private def read (n w : Nat) (digests : List Digest) (chunks : List Bytes) :
    Check ShuffleTranscript.Rows := ((MixOutput.read n w digests pop).run.run chunks).1

private def refuses (why : String) (got : Check ShuffleTranscript.Rows) : IO Unit := do
  match got with
  | .error e => unless e == why do throw (IO.userError s!"expected {why}, got {e}")
  | .ok _ => throw (IO.userError s!"expected {why}, got rows")

def main : IO Unit := do
  let identity := point 1
  let generator := point g
  let a := [(identity,generator)]
  let b := [(generator,identity)]
  let c := [(generator,generator)]
  let first := packet [a,b]
  let second := packet [c]
  let chunks := [first,second]
  let digests := chunks.map pin
  let actual ← IO.ofExcept (read 3 1 digests chunks)
  unless actual == [a,b,c] do throw (IO.userError "different mix output row order")
  refuses "row.body-digest" (read 3 1 digests [second,first])
  refuses "row.missing" (read 3 1 digests [first])
  refuses "invalid-wire" (read 3 1 digests [first,second,second])
  refuses "tally.input" (read 1 1 [pin first] [first])
  refuses "tally.input" (read 2 1 digests chunks)
  refuses "tally.input" (read 4 1 digests chunks)
  refuses "tally.input" (read 3 2 digests chunks)
  refuses "row.missing" (read 50000 256 [pin first] [])
  refuses "limits.exceeded" (read 50001 1 [] [])
  refuses "limits.exceeded" (read 1 257 [] [])
  refuses "tally.input" (read 0 1 [] [])
  refuses "tally.input" (read 1 0 [] [])
  let checkChunk := fun raw => read 1 1 [pin raw] [raw]
  refuses "encoding.shape" (checkChunk (encode (.uint 0)))
  refuses "tally.input" (checkChunk (packet []))
  refuses "suite.element" (checkChunk (packet [[(point 0,generator)]]))
  refuses "suite.element" (checkChunk (packet [[(generator,generator.push 0)]]))
  IO.println "Mix output matrix order, digests, dimensions, subgroup and EOF checks passed."
