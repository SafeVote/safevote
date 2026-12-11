import SafeVote.Format2.DraftChoices

/-! Development-only benchmark of named choice mapping.
    Native: `make signed-ballot-test drivers=BenchmarkChoiceNames`.
    Wasm: `python3 -IB wasm/build.py --benchmark-choices --fetch`.

    Set SV_CHOICE_FACTORS=1 on either command for matched count × width trials.
    On Wasm, SV_CHOICE_ALLOCATIONS=1 instead reports malloc calls over
    those same batches. Add SV_CHOICE_SHA=1 to the allocation command to
    isolate the public options hash. All modes check results. The default
    compares mapping positions.
    Neither times sample generation, election verification or sealing.
    Synthetic inputs only.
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

open SafeVote.Profile
open Lean (Json toJson)

private structure Trial where
  input : Sample
  wire : ByteArray
  malformed : ByteArray
  names : List Token
  padded : List ByteArray
  display : ByteArray
  digest : ByteArray

-- The display control hashes a synthetic public options array only. The
-- actual draft hashes a full presentation, never a list of private marks.
private def trial (k width : Nat) : IO Trial := do
  let x ← sample 64 k width false
  let selected := x.selected.map fun t => Value.text t.val
  let wire := encode (.array [.text "sv2/private-choices/1", .bytes (zeros 32), .text "west",
    .array [.array [.text "city", .array selected]]])
  -- Same length: '/' is forbidden in a token. For an empty selection the
  -- final byte instead changes the type of the empty array.
  let malformed := wire.set! (wire.size - 1) 47
  let names := x.canonical ++ x.selected
  let padded := names.map fun t =>
    let raw := t.val.toUTF8
    ByteArray.mk #[raw.size.toUInt8] ++ raw ++ zeros (64 - raw.size)
  let options := x.canonical.zipIdx.map fun (id,i) => Json.mkObj
    [("id", toJson id.val), ("canonicalIndex", toJson i), ("kind", toJson "option"),
     ("title", toJson s!"Option {i}"), ("candidateId", .null)]
  let display := (toJson options).compress.toUTF8
  return ⟨x, wire, malformed, names, padded, display, sha display⟩

private inductive Phase where
  | read | invalid | prepare | copy65 | columns | optionsSha | loop

-- The copy control includes allocation, traversal and comparison of the
-- same 65-byte outputs as prepare. Only the Wasm allocation run counts requests.
private def blank := zeros 65

@[noinline] private def checkPhase (phase : Phase) (cases : Array Trial) (i : Nat) : Bool :=
  match cases[i % 2]? with
  | none => false
  | some x =>
    match phase with
    | .read =>
      match ChoiceWire.read x.wire with
      | .ok packet =>
        match packet.choices with
        | [(contest, selected)] => packet.amendment.val == zeros 32 &&
            packet.styleId.val == "west" && contest.val == "city" && selected == x.input.selected
        | _ => false
      | _ => false
    | .invalid =>
      match ChoiceWire.read x.malformed with
      | .error reason => reason == "invalid-wire"
      | _ => false
    | .prepare => x.names.map (fun t => (ChoiceName.prepare t).bytes) == x.padded
    | .copy65 => x.padded.map (fun b => b.copySlice 0 blank 0 65) == x.padded
    | .columns => DraftChoices.columns x.input.canonical x.input.selected == x.input.expected
    | .optionsSha => sha x.display == x.digest
    | .loop => x.wire.size > 0

private def batchDelta (phase : Phase) (cases : Array Trial) (calls : Nat) : IO Nat := do
  let start ← IO.monoNanosNow
  for i in [:calls] do
    unless checkPhase phase cases i do throw (IO.userError "wrong named-choice result")
  return (← IO.monoNanosNow) - start

@[export sv_choice_factors]
def benchmarkChoiceFactors (allocations : Bool) : IO String := do
  let mut cases := #[]
  for width in [2,12,64] do
    for k in [0,1,8,64] do
      let a ← trial k width
      let b ← trial k width
      cases := cases.push (k, width, a.wire.size, a.display.size, #[a,b])
  -- Raw totals per batch, not per call. Rotate the starting cell in
  -- each round. Each phase uses the same batch size for every cell.
  let unit := if allocations then "malloc_calls,loop_malloc_calls" else "elapsed_ns"
  let mut csv := s!"phase,round,options,selected,name_bytes,wire_bytes,display_bytes,calls,{unit}"
  for (label,phase,calls) in [("read", Phase.read, 32), ("invalid", .invalid, 32),
      ("prepare", .prepare, 128), ("copy65", .copy65, 128), ("columns", .columns, 128),
      ("options_sha", .optionsSha, 4)] do
    for (_,_,_,_,pair) in cases do
      let _ ← batchDelta phase pair 2
    for round in [:5] do
      for j in [:cases.size] do
        let some (k,width,wire,display,pair) := cases[(j + 5 * round) % cases.size]?
          | throw (IO.userError "missing choice trial")
        let delta ← batchDelta phase pair calls
        csv := csv ++ s!"\n{label},{round+1},64,{k},{width},{wire},{display},{calls},{delta}"
        -- Include harness overhead separately. The control does the same
        -- loop and pair selection, checking only that the input exists.
        if allocations then
          let control ← batchDelta .loop pair calls
          unless delta > control do throw (IO.userError "missing allocation count")
          csv := csv ++ s!",{control}"
  return csv

-- Count the calls made by an imported stage and its output check. Inputs,
-- expected results and CSV formatting are all outside the pair of reads.
@[noinline] private def requests {α β : Type} [BEq β] (f : α → β) (x : α) (expected : β) :
    IO Nat := do
  let start ← IO.monoNanosNow
  unless f x == expected do throw (IO.userError "wrong SHA-256 stage")
  return (← IO.monoNanosNow) - start

open Hash.Sha256

-- Candidate upstream substitution for the list-backed vector constructor.
-- The benchmark compares both constructors without replacing the dependency.
private theorem ofFn_eq {α : Type} {n : Nat} (f : Fin n → α) :
    Vector.ofFn f = Vec.ofFn f := by
  apply Vector.ext
  intro i hi
  rw [Vector.getElem_ofFn, Vec.getElem_ofFn]

private def vectors (n : Nat) : IO (Nat × Nat) := do
  let fill (base : UInt32) (i : Fin n) := base + i.val.toUInt32
  let v := Vec.ofFn (fill 1)
  let list ← requests (fun base => Vec.ofFn (fill base)) 1 v
  let direct ← requests (fun base => Vector.ofFn (fill base)) 1 v
  return (list, direct)

private def rounds (schedule : Vector UInt32 64) : Fast.St :=
  Nat.fold 64 (Fast.round schedule) Fast.H0

@[export sv_choice_sha]
def benchmarkChoiceSha : IO String := do
  let mut csv := "name_bytes,display_bytes,blocks,pad,words_per_block,init_per_block," ++
    "expand_per_block,rounds_per_block,finish_per_block,squeeze,full,high_words," ++
    "squeeze_zero,squeeze_high,list_vectors,direct_vectors"
  -- Fast.bytesOfWord converts each unshifted UInt32 through Nat. Compare
  -- zero with the first word above wasm32's immediate Nat range.
  let control (word : UInt32) : IO Nat := do
    let st : Fast.St := Vector.replicate 8 word
    requests Fast.squeeze st (Fast.squeeze st)
  let low ← control 0
  let high ← control 0x80000000
  -- Independent hashlib.sha256 answers over the compact, key-sorted JSON.
  for (width,answer) in [
      (2, "498c9aaf21550494d09c3586fb53ab08ba530f8cf569b901d33e494c56ab0480"),
      (12,"c65d9f872e58cd22cc69a3b8366a271390959959c0b8a67f1537a0fc1895feb3"),
      (64,"7d3388a6183535fa84faff044a94bbf6c411c54d89ba6065895bad71b917a7cc")] do
    let sample ← trial 0 width
    unless Hex.encode sample.digest == answer do throw (IO.userError "wrong public options hash")
    let raw := sample.display
    let padded := Fast.padBytes raw
    let blocks := padded.size / 64
    let words := Fast.wordsAt padded 0
    let sched := Fast.schedule words
    let state := Fast.hashAll padded
    let highWords := state.toArray.countP (· ≥ 0x80000000)
    -- Take differences of nested stages on the first block. Check the
    -- implied sum against the entire imported core and the full API.
    let pad ← requests Fast.padBytes raw padded
    let parse ← requests (fun p => Fast.wordsAt p 0) padded words
    let init ← requests Fast.scheduleInit words (Fast.scheduleInit words)
    let schedule ← requests Fast.schedule words sched
    let round ← requests rounds sched (rounds sched)
    let compress ← requests (Fast.compress Fast.H0) words (Fast.compress Fast.H0 words)
    let core ← requests Fast.hashAll padded state
    let squeeze ← requests Fast.squeeze state sample.digest
    let full ← requests sha raw sample.digest
    unless core == (parse + compress) * blocks && full == pad + core + squeeze &&
        schedule ≥ init && compress ≥ schedule + round &&
        8 * squeeze == (8 - highWords) * low + highWords * high do
      throw (IO.userError "SHA-256 allocation counts did not reconcile")
    let mut list := 0
    let mut direct := 0
    for n in [16,64,8] do
      let (l,d) ← vectors n
      list := list + l
      direct := direct + d
    csv := csv ++ s!"\n{width},{raw.size},{blocks},{pad},{parse},{init},{schedule - init}," ++
      s!"{round},{compress - schedule - round},{squeeze},{full},{highWords},{low},{high},{list},{direct}"
  return csv

def main : IO Unit := do
  if (← IO.getEnv "SV_CHOICE_ALLOCATIONS").isSome || (← IO.getEnv "SV_CHOICE_SHA").isSome then
    throw (IO.userError "Allocation counts require the disposable Wasm build")
  match ← IO.getEnv "SV_CHOICE_FACTORS" with
  | none => IO.println (← benchmarkChoiceNames)
  | some "1" => IO.println (← benchmarkChoiceFactors false)
  | _ => throw (IO.userError "Expected SV_CHOICE_FACTORS=1 or unset")
