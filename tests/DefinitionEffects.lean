import SafeVote.Format2.DefinitionEffects

open SafeVote SafeVote.Cbor SafeVote.Format2 SafeVote.Format2.DefinitionEffects

-- Isolate the two-version comparison. Complete signed records are tested separately.
private def name (title : String) : Value := .array [.array [.text "en", .text title]]

private def option (id kind title : String) (candidates : List String := [])
    (parties : List String := []) : Value :=
  .array [.text id, .text kind, .array (candidates.map Value.text),
    .array (parties.map Value.text), name title, .array []]

private def race (id kind title : String) (options : List Value) (votes : UInt64 := 1) : Value :=
  .array [.text id, .text kind, name title, .text "ward", .text "approval",
    .uint votes, .uint (if kind == "candidate" then 1 else 0), .uint 0, .uint 1, .array options,
    .array [], .text "dl", .text "sum", .array [], .array [],
    .array [.text "plurality", .array []], .array [], .array []]

private def city (id title : String) (options : List String) (votes : UInt64 := 1) : Value :=
  race id "measure" title (options.map fun x => option x "choice" x) votes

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

private def withCredentials (v : Value) (kinds : List String) (refs : List (String × String)) : Value :=
  match v with
  | .array xs =>
    let settings := List.replicate 8 (Value.array []) ++ [.array (kinds.map Value.text)]
    let markers := refs.map fun (kind, value) => Value.array [.text kind, .text value]
    .array ((xs.set 11 (.array settings)).set 12 (.array markers))
  | other => other

private def credentialChanges (v : Value) : IO Unit := do
  let allowed := ["voter-hybrid","webauthn-es256"]
  let marker := WebAuthnPolicy.marker WebAuthnPolicy.testPin
  let locked := withCredentials v allowed [marker]
  let hybrid := withCredentials v ["voter-hybrid"] [marker]
  compareViews locked locked []
  compareViews hybrid (withCredentials v ["voter-hybrid"] []) []
  compareViews locked hybrid [] "amend.field"
  compareViews hybrid locked [] "amend.field"
  for refs in [[], [("other", marker.2 ++ "00")], [marker, marker]] do
    compareViews locked (withCredentials v allowed refs) [] "amend.field"

def main : IO Unit := do
  let first := city "city" "Name" ["a","b"]
  let fixed := city "city" "Corrected" ["a","b"]
  let other := city "library" "Books" ["x","y"]
  let old := view [first, other]
  let keep : Token × Token := (.of "city", .of "count")
  let drop : Token × Token := (.of "city", .of "void")
  let second : Token × Token := (.of "library", .of "void")
  let bad := "amend.contests"
  credentialChanges old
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
  -- Both sides are supported contests. Only the reference or kind changes.
  let candidate := fun who title =>
    race "city" "candidate" "Mayor" [option "a" "candidate" title [who]]
  let original := candidate "alice" "A"
  let replaced := candidate "bob" "A"
  let renamed := candidate "alice" "Alice"
  let blank := race "city" "measure" "Name" [option "a" "blank" "a", option "b" "choice" "b"]
  let units := (∅ : Definition.Ids).insert "ward"
  let candidates := ((∅ : Definition.Ids).insert "alice").insert "bob"
  for v in [original, replaced, renamed, first, blank] do
    let .ok _ := Definition.contest ⟨2,2,2,1,0,20,false⟩ units candidates v
      | throw (IO.userError "unsupported test contest")
  compareViews (view [original]) (view [renamed]) [keep]
  for (before, after) in [(original, replaced), (first, blank)] do
    compareViews (view [before]) (view [after]) [keep] bad
    compareViews (view [before]) (view [after]) [drop]
  -- Party endorsements are reserved in the schema. Exercise the projection
  -- without claiming that the current definition reader accepts parties.
  let endorsed := fun ids =>
    view [race "city" "candidate" "Mayor" [option "a" "candidate" "A" ["alice"] ids]]
  compareViews (endorsed ["left","right"]) (endorsed ["right","left"]) [keep] bad
  for change in [view [first,other] ["b","a"], view [first,other] ["a","c"],
      view [first,other] (styles := ["s"]), view [first,other] (authority := "new"),
      view [first,other] (eid := "other")] do
    compareViews old change [] "amend.field"
  IO.println "Definition invariants, old contest order and count/void rules passed."
