import SafeVote.Format2.DefinitionSelection

open SafeVote SafeVote.Cbor SafeVote.Format2 SafeVote.Format2.DefinitionEffects
  SafeVote.Format2.DefinitionTimeline SafeVote.Format2.DefinitionSelection

private def marker : Digest := ⟨⟨Array.replicate 32 0⟩, by decide⟩

-- Exercise checked effects without inventing signatures or a log.
private def transition (n : Nat) (old next : List Contest) (effects : Effects) :
    IO Change := do
  let .ok _ := verify ⟨.empty, old⟩ ⟨.empty, next⟩ effects
    | throw (IO.userError s!"bad effects at {n}")
  return ⟨2 * n, (n + 9).toUInt64, n, marker, marker, effects, .array [], .array [], 1⟩

def main : IO Unit := do
  let city := Token.of "city"
  let park := Token.of "park"
  let newId := Token.of "added"
  let c : Contest := ⟨city, "name".toUTF8, "ab".toUTF8⟩
  let title := { c with body := "correction".toUTF8 }
  let columns := { c with body := "other".toUTF8, layout := "ba".toUTF8 }
  let p : Contest := ⟨park, "p".toUTF8, "xy".toUTF8⟩
  let more : Contest := ⟨newId, "added".toUTF8, "uv".toUTF8⟩
  let keep := (city, Token.of "count")
  let drop := (city, Token.of "void")
  let fix ← transition 1 [c,p] [title,p] [keep]
  let remove ← transition 2 [title,p] [p] [drop]
  let add ← transition 3 [p] [p,c,more] []
  let again ← transition 4 [p,c,more] [p,title,more] [keep]
  let reshape ← transition 5 [p,title,more] [p,columns,more] [drop]
  let optional ← transition 2 [title,p] [c,p] [drop]
  let changes := [fix,remove,add,again]
  let parts := [(city,1), (park,2)]
  let final := [newId,park,city]
  let check := fun (label : String) (test : Bool) => do
    unless test do throw (IO.userError label)
  check "title and unchanged" (retain [city,park] [park,city] 0 [fix] parts == parts)
  check "optional void" (retain [city,park] [city,park] 0 [fix,optional] parts == [(park,2)])
  check "removed then added" (retain final final 0 changes parts == [(park,2)])
  check "ballot between corrections" (retain final final 1 changes parts == [(park,2)])
  check "no synthetic parts" (retain final final 2 changes [(park,2)] == [(park,2)])
  check "reintroduced" (retain final final 3 changes parts == parts)
  check "final roll style" (retain final [newId,city] 3 changes parts == [(city,1)])
  check "final contest missing" (retain [park] final 3 changes parts == [(park,2)])
  check "changed shape" (retain final final 4 (changes ++ [reshape]) parts == [(park,2)])
  check "same state" (retain final final 5 (changes ++ [reshape]) parts == parts)
  check "nothing survives" (retain final [city] 1 changes parts == [])
