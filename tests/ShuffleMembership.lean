import SafeVote.Format2.ShuffleMembership

/-! Public integer shuffle inputs. Worker choices must preserve both coordinate
checks, membership, canonical width, and the order-independent conjunction. -/
open SafeVote.Profile SafeVote.Format2.ShuffleMembership

private def expect (name : String) (got wanted : Bool) : IO Unit :=
  unless got == wanted do throw (IO.userError name)

private def controls : IO Unit := do
  let one := point 1
  let generator := point g
  let outsider := point (p-1)
  expect "subgroup generator" (pointOK generator) true
  expect "valid width outside subgroup" (pointOK outsider) false
  expect "short encoding" (pointOK (generator.extract 1 512)) false
  for workers in [0,1,2,3,8,9,10000] do
    expect "empty proof vector" (vector [] workers) true
    expect "empty matrix" (matrix [] workers) true
    let points := List.replicate 31 one ++ [generator]
    expect "valid vector" (vector points workers) true
    for idx in [0,7,8,15,31] do
      expect "invalid vector" (vector (points.set idx outsider) workers) false
    let rows := List.replicate 32 [(one, one)]
    expect "valid matrix" (matrix rows workers) true
    for idx in [0,15,31] do
      expect "invalid first coordinate" (matrix (rows.set idx [(point 0,one)]) workers) false
      expect "invalid second coordinate" (matrix (rows.set idx [(one,outsider)]) workers) false

private def benchmark : IO Unit := do
  let points := (List.range 512).map fun i => point (power g (i+1))
  for workers in [1,8,8,1] do
    let start ← IO.monoMsNow
    expect "mixed subgroup powers" (vector points workers) true
    IO.println s!"{workers} workers, {points.length} points, {(← IO.monoMsNow) - start} ms"

def main (args : List String) : IO Unit := do
  controls
  if args == ["--benchmark"] then benchmark
  else unless args.isEmpty do throw (IO.userError "expected no arguments or --benchmark")
  IO.println "Shuffle membership passed for valid and invalid vectors and both matrix coordinates."
