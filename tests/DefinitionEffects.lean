import SafeVote.Format2.DefinitionEffects

open SafeVote SafeVote.Cbor SafeVote.Format2 SafeVote.Format2.DefinitionEffects

-- Isolate the two-version comparison. Complete signed records are tested separately.
private def city (id title : String) (options : List String) (votes : UInt64 := 1) : Value :=
  .array [.text id, .text "measure", .text title, .text "ward", .text "approval",
    .uint votes, .uint 0, .uint 0, .uint 1, .array (options.map fun x => .array [.text x]),
    .array [], .text "dl", .text "sum", .array [], .array [], .array [], .array [], .array []]

private def view (cs : List Value) (units : List String := ["a","b"])
    (styles : List String := ["s","t"]) (authority := "locked") (eid := "office") : Value :=
  let ids := fun (xs : List String) => Value.array (xs.map fun s => .array [.text s])
  .array [.text "sv2", .text "sv2-int4096-sha256", .text "test", .array [],
    .array [.text eid], ids units, .array [], .array [], .array cs, ids styles,
    .text authority, .array [], .array []]

private def compareViews (old current : Value) (effects : Effects) (expected := "ok") : IO Unit := do
  let .ok a := fields old | throw (IO.userError "bad old test shape")
  let .ok b := fields current | throw (IO.userError "bad new test shape")
  let found := match verify a b effects with
    | .ok _ => "ok"
    | .error e => e
  unless found == expected do throw (IO.userError s!"expected {expected}, got {found}")

def main : IO Unit := do
  let first := city "city" "Name" ["a","b"]
  let fixed := city "city" "Corrected" ["a","b"]
  let other := city "library" "Books" ["x","y"]
  let old := view [first, other]
  let keep : Token × Token := (.of "city", .of "count")
  let drop : Token × Token := (.of "city", .of "void")
  let second : Token × Token := (.of "library", .of "void")
  let bad := "amend.contests"
  compareViews old old []
  compareViews old old [keep] bad
  compareViews old (view [other, first] (styles := ["t","s"])) []
  compareViews (view [first]) old []
  compareViews (view [first]) old [second] bad
  compareViews old (view [fixed, other]) [keep]
  compareViews old (view [fixed, other]) [drop]
  compareViews old (view [fixed]) [keep,second]
  compareViews old (view [fixed]) [second,keep] bad
  compareViews old (view [fixed]) [keep] bad
  compareViews old (view [fixed]) [keep,keep] bad
  compareViews old (view [other]) [drop]
  compareViews old (view [other]) [keep] bad
  for change in [city "city" "Name" ["b","a"], city "city" "Name" ["a","c"],
      city "city" "Name" ["a","b"] 2] do
    compareViews old (view [change,other]) [drop]
    compareViews old (view [change,other]) [keep] bad
  for change in [view [first,other] ["b","a"], view [first,other] ["a","c"],
      view [first,other] (styles := ["s"]), view [first,other] (authority := "new"),
      view [first,other] (eid := "other")] do
    compareViews old change [] "amend.field"
  IO.println "Definition invariants, old contest order and count/void rules passed."
