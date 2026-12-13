import SafeVote.Format2.ShuffleMultiExp
import SafeVote.Format2.ShuffleCommitments

/-! Native comparison of independent powers with the public radix-32 buckets.
The benchmark times only the two product functions on identical fixture data.
Pass a row count to repeat the comparison for a different public workload. -/
open SafeVote.Profile SafeVote.Format2

-- Keep the measured baseline independent of the compiler's weightedProduct selector.
private def independent (bases es : List Nat) : Nat :=
  (bases.zip es).foldl (fun acc t => mul acc (power t.1 t.2)) 1

private def check (bases exponents : List Nat) : IO Unit := do
  let expected := independent bases exponents
  unless ShuffleMultiExp.product bases exponents == expected &&
      ShuffleCommitments.weightedProduct bases exponents == expected do
    throw (IO.userError "public weighted product differs")

private def workload (n : Nat) : List Nat × List Nat := Id.run do
  let mut x := g
  let mut bases := #[]
  let mut exponents := #[]
  for i in [:n] do
    x := mul x g
    bases := bases.push x
    exponents := exponents.push (num (sha (scalar i)) % q)
  return (bases.toList,exponents.toList)

private def timed (f : List Nat → List Nat → Nat) (bases es : List Nat) : IO (Nat × Nat) := do
  let start ← IO.monoNanosNow
  let result := f bases es
  let finish ← IO.monoNanosNow
  return (result, finish-start)

private def checkColumns (width : Nat) (rows : List ShuffleCommitments.Row) (es : List Nat) : IO Unit := do
  let expected := (rows.zip es).foldl ShuffleCommitments.addRow (List.replicate width (1,1))
  unless ShuffleCommitments.columnProducts width rows es == expected do
    throw (IO.userError s!"column product differs at width={width}, rows={rows.length}, weights={es.length}")

private def columns : IO Unit := do
  let inputs := (List.range 33).map fun i => [(point (i+2), point (2*i+1))]
  let weights := (List.range 33).map fun i => if i % 3 == 0 then 0 else i+31
  for n in [0,1,31,32,33] do
    checkColumns 1 (inputs.take n) (weights.take n)
  for n in [0,31,32] do
    checkColumns 1 (inputs.take n) weights
    checkColumns 1 inputs (weights.take n)
  for idx in [0,16,32] do
    checkColumns 1 (inputs.set idx []) weights
    checkColumns 1 (inputs.set idx [(point 2,point 3),(point 4,point 5)]) weights
  checkColumns 0 inputs weights
  checkColumns 2 inputs weights
  checkColumns 2 (inputs.map fun row => row ++ row) weights

def main (args : List String) : IO Unit := do
  columns
  for bases in [[],[3],[0,1,g,p,p+1]] do
    for exponents in [[],[0],[1,31,32,33,2^270 + 31],[q-1,0,31]] do
      check bases exponents
  let n ← match args with
    | [] => pure 64
    | [s] => match s.toNat? with
      | some count => pure count
      | none => throw (IO.userError "expected a row count")
    | _ => throw (IO.userError "expected zero or one row count")
  let (bases,es) := workload n
  let (old,oldNs) ← timed independent bases es
  let (new,newNs) ← timed ShuffleMultiExp.product bases es
  unless old == new && ShuffleCommitments.weightedProduct bases es == old do throw (IO.userError s!"different products for {n} public terms")
  IO.println s!"rows={n} independent_ns={oldNs} bucket_ns={newNs}"
