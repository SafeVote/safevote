import SafeVote.Cbor.Codec

/-! Native microbenchmark. Build the Codec module for the revision under test,
    then run the driver as a normal compiled Lean test. Use no input files. -/

open SafeVote.Cbor

private def sample (pattern : String) : Array String :=
  let s := String.join (List.replicate 16 pattern)
  #[s, String.ofList s.toList.reverse]

@[noinline] private def accepted (names : Array String) (i : Nat) : Bool :=
  match names[i % 2]? with
  | some s => isToken s
  | none => false

private def timeTokens (names : Array String) (calls : Nat) : IO Nat := do
  let start ← IO.monoNanosNow
  for i in [:calls] do
    unless accepted names i do throw (IO.userError "invalid token")
  return (← IO.monoNanosNow) - start

def main : IO Unit := do
  let groups := #[("digits", sample "0198"), ("uppercase", sample "AZBN"),
    ("lowercase", sample "azbn"), ("punctuation", sample "-._:")]
  for (_, names) in groups do
    unless names.all (·.utf8ByteSize == 64) do throw (IO.userError "wrong length")
    let _ ← timeTokens names 2000
  let calls := 20000
  let mut csv := "round,class,calls,elapsed_ns"
  for i in [:8] do
    for j in [:groups.size] do
      let some (label, names) := groups[(i+j) % groups.size]? | throw (IO.userError "missing sample")
      let elapsed ← timeTokens names calls
      csv := csv ++ s!"\n{i},{label},{calls},{elapsed}"
  IO.println csv
