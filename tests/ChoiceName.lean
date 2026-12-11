import SafeVote.Format2.ChoiceName

/- Compare prepared choice names with ordinary string equality. All inputs
   are synthetic. Report only the failing positions in the test matrix. -/
open SafeVote.Cbor SafeVote.Format2

private def checkedToken (s : String) : IO Token := do
  if h : isToken s = true then return ⟨s, h⟩
  throw (IO.userError "invalid choice-name fixture")

def main : IO Unit := do
  let alphabet := "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._:"
  let allowed := alphabet.toUTF8.data
  for n in [:256] do
    let b := n.toUInt8
    unless tokenByte b == allowed.contains b do
      throw (IO.userError s!"unexpected identifier classification for byte {n}")
  let singles := alphabet.toList.map String.singleton
  -- Every legal length is a prefix of the next. At full width, change
  -- exactly one byte at each position, including the last one.
  let run := fun n => String.ofList (List.replicate n 'a')
  let widths := (List.range 64).map fun i => run (i + 1)
  let changed := (List.range 64).map fun i => run i ++ "A" ++ run (63 - i)
  let tails := ["-:", ":-", "._", "_.", "-:"].map fun ending => run 62 ++ ending
  let names ← (singles ++ widths ++ changed ++ tails).mapM checkedToken
  let prepared := (names.map fun t => (t.val, ChoiceName.prepare t)).zipIdx
  for ((a, x), i) in prepared do
    for ((b, y), j) in prepared do
      unless ChoiceName.equal x y == (a == b) do
        throw (IO.userError s!"choice-name mismatch at {i}, {j}")
  IO.println s!"Choice-name equality passed {names.length ^ 2} ordered pairs."
