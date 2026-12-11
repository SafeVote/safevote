import SafeVote.Format2.DraftChoices

/-! Development-only benchmark of named choice mapping.
    Native: `make signed-ballot-test drivers=BenchmarkChoiceNames`.
    Wasm: `python3 -IB wasm/build.py --benchmark-choices --fetch`.

    Times include checking the complete output. They exclude generating
    names, parsing, checking the election and sealing. Synthetic inputs only.
    Timing results alone cannot establish constant-time execution. -/

open SafeVote.Cbor SafeVote.Format2

private structure Sample where
  canonical : List Token
  selected : List Token
  expected : List Nat

private def name (width i : Nat) : IO Token := do
  let suffix := toString i
  let s := String.ofList (List.replicate (width - suffix.length) 'x') ++ suffix
  if ok : isToken s then return ⟨s, ok⟩
  throw (IO.userError "invalid synthetic option")

private def sample (n k width : Nat) (last : Bool) : IO Sample := do
  -- Construct selected names separately so a match cannot just compare
  -- the canonical token with itself by pointer identity.
  let canonical ← (List.range n).mapM (name width)
  let selected ← (List.range k).mapM fun i => name width (if last then n - 1 - i else i)
  let expected := (List.range n).map fun i =>
    if (if last then n - k ≤ i else i < k) then 1 else 0
  return ⟨canonical, selected, expected⟩

-- Choose between two independently allocated copies on every call. Keep
-- the changing index and the result check inside the compiled loop.
@[noinline] private def checkAt (cases : Array Sample) (i : Nat) : Bool :=
  match cases[i % 2]? with
  | some x => DraftChoices.columns x.canonical x.selected == x.expected
  | none => false

private def timeCalls (cases : Array Sample) (calls : Nat) : IO Nat := do
  let start ← IO.monoNanosNow
  for i in [:calls] do
    unless checkAt cases i do throw (IO.userError "wrong choice columns")
  let elapsed := (← IO.monoNanosNow) - start
  return (elapsed + calls / 2) / calls

private def comparePositions (n k width : Nat) : IO String := do
  let inputs (last : Bool) : IO (Array Sample) := do
    return #[← sample n k width last, ← sample n k width last]
  let early ← inputs false
  let late ← inputs true
  let calls := max 2 (min 20000 (500000 / (n * k)))
  let _ ← timeCalls early 2
  let _ ← timeCalls late 2
  let mut left := []
  let mut right := []
  for i in [:5] do
    if i % 2 == 0 then
      left := (← timeCalls early calls) :: left
      right := (← timeCalls late calls) :: right
    else
      right := (← timeCalls late calls) :: right
      left := (← timeCalls early calls) :: left
  let report (order : String) (times : List Nat) : IO String := do
    let [lo, _, mid, _, hi] := times.mergeSort | throw (IO.userError "missing sample")
    return s!"{n},{k},{width},{order},{calls},{lo},{mid},{hi}"
  return (← report "first" left) ++ "\n" ++ (← report "last" right)

@[export sv_choice_benchmark]
def benchmarkChoiceNames : IO String := do
  let mut csv := "options,selected,name_bytes,order,calls_per_sample,min_ns,median_ns,max_ns"
  -- First k in ascending order vs last k in descending order. At full
  -- approval the two input orders produce exactly the same mark vector.
  for (n,k,width) in [(2,1,2), (12,3,12), (64,8,12), (1024,1,64),
                       (1024,512,64), (1024,1024,64)] do
    csv := csv ++ "\n" ++ (← comparePositions n k width)
  return csv

def main : IO Unit := do
  IO.println (← benchmarkChoiceNames)
