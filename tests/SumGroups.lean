import SafeVote.Format2.SumGroups

/-! One participating ballot per input cell. Cell repeats count separately. -/
open SafeVote.Cbor SafeVote.Format2.SumGroups

private def accept (units : List Token) (minimum : Nat) (counted : List Cell)
    (groups : List Group) : IO Unit := do
  match verify units minimum counted groups with
  | .error reason => throw (IO.userError s!"valid grouping refused: {reason}")
  | .ok _ => pure ()

private def refuse (units : List Token) (minimum : Nat) (counted : List Cell)
    (groups : List Group) : IO Unit := do
  match verify units minimum counted groups with
  | .error "tally.group" => pure ()
  | .error reason => throw (IO.userError s!"unexpected refusal: {reason}")
  | .ok _ => throw (IO.userError "invalid grouping accepted")

def main : IO Unit := do
  -- The definition's order differs from lexical order. The two categories
  -- differ both in length and in their bytewise order. A third unit is idle.
  let west := Token.of "west"
  let east := Token.of "east"
  let units := [west, east, .of "quiet"]
  let a : Cell := ⟨west, .of "aa"⟩
  let b : Cell := ⟨west, .of "z"⟩
  let c : Cell := ⟨east, .of "aa"⟩
  let d : Cell := ⟨east, .of "z"⟩
  let counted := [b, d, a, c, a, d]
  let ac : Group := ⟨[a,c],3⟩
  let bd : Group := ⟨[b,d],3⟩
  let all : Group := ⟨[a,b,c,d],6⟩
  accept units 3 counted [ac,bd]
  accept units 3 counted.reverse [ac,bd]
  accept units 99 counted [all]
  accept units 99 [] []
  accept units 0 [a] [⟨[a],1⟩]
  refuse units 4 counted [ac,bd]
  refuse units 0 counted []
  refuse units 0 [] [⟨[],0⟩]
  refuse units 0 [] [⟨[a],0⟩]
  refuse units 0 counted [all, ⟨[],0⟩]
  -- Totals still sum to six, but the proposed subtotals are wrong.
  refuse units 1 counted [⟨[a,c],2⟩,⟨[b,d],4⟩]
  refuse units 0 counted [⟨[a,b,c],4⟩]
  refuse units 0 counted [⟨[a,b,c,d,⟨.of "quiet",.of "z"⟩],6⟩]
  refuse units 0 counted [⟨[a,a,b,c,d],8⟩]
  refuse units 0 counted [ac,⟨[b,c,d],4⟩]
  refuse units 0 counted [bd,ac]
  refuse units 0 counted [⟨[b,a,c,d],6⟩]
  refuse units 0 counted [⟨[c,d,a,b],6⟩]
  refuse [west] 0 counted [all]
  refuse [west,east,west] 0 counted [all]
  -- These pairs collide if unit and category are joined using a colon.
  let x : Cell := ⟨.of "a:b", .of "c"⟩
  let y : Cell := ⟨.of "a", .of "b:c"⟩
  accept [x.unitId,y.unitId] 1 [x,y,x] [⟨[x],2⟩,⟨[y],1⟩]
  refuse [x.unitId,y.unitId] 0 [x,y,x] [⟨[x],3⟩]
  -- High turnout in one cell must not cause a per-ballot search.
  accept units 1 (List.replicate 32768 a ++ [d]) [⟨[a],32768⟩,⟨[d],1⟩]
  -- Across many distinct cells the submitted order may differ from the
  -- ballot order. Fixed-width category names preserve their lexical order.
  let cells ← (List.range 4096).mapM fun i => do
    let name := toString (10000 + i)
    if ok : isToken name = true then return (⟨west, ⟨name,ok⟩⟩ : Cell)
    else throw (IO.userError "bad test category")
  accept units 1 cells.reverse (cells.map fun cell => ⟨[cell],1⟩)
  IO.println "Sum groups cover exactly the occupied cells in definition order and conserve turnout"
