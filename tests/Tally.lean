import SafeVote.Format2.Tally

/-! An independently signed three-registration election. Recreate the
    public evidence with node tests/generate-views.ts --tally. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b, h⟩
  throw (IO.userError "invalid digest")

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/tally.txt"
  let fields ← lines.toList.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  let [raw,pin,code,head,west,newKey,note,lockBody,second,
       c1,c2,s12,s21,f1,f2,lock,h1,amend,other,h2] := fields.take 20
    | throw (IO.userError "bad fixture rows")
  let [bc1,bc2,bs12,bs21,bf1,bf2,part2,amendBody,first,oldKey,part1,
       quiet,quietKey,east,eastKey,third,part3] := (fields.drop 20).take 17
    | throw (IO.userError "bad fixture bodies")
  let d ← unwrap (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) raw)
  let expected ← digest code
  let before := [c1,c2,s12,s21,f1,f2,lock,h1].map fun b => RollPrefix.Row.mk b none
  let rows := before ++ [⟨amend,some (amendBody,newKey)⟩, ⟨other,none⟩, ⟨h2,none⟩]
  let a : LockedLog.Earlier := ⟨first,oldKey,[part1]⟩
  let b : LockedLog.Earlier := ⟨third,eastKey,[part3]⟩
  let revised : LockedLog.Earlier := ⟨second,newKey,[part2]⟩
  let roll := [(west,oldKey),(quiet,quietKey),(east,eastKey)]
  let x : Audit.Input := ⟨rows,[bc1,bc2,bs12,bs21,bf1,bf2],note,lockBody,head,roll,[a,b,revised]⟩
  unless fields.length == 143 do throw (IO.userError "wrong tally fixture length")
  let f := fun (i : Nat) => fields[i]!
  let closed := fun (n : Nat) (entries bodies : List Nat) =>
    Lifecycle.Input.mk {x with note := f n, rows := x.rows ++ entries.map (fun i => ⟨f i,none⟩)}
      (bodies.map f)
  let base := closed 95 [38,96] [43,97]
  let audited ← unwrap (Lifecycle.verify d expected base)
  let row := fun i => TallyLog.Row.mk (f i) (f (i+1))
  let packet := fun i => TallyLog.Input.mk (f i) [row (i+1)]
  let verify := Tally.verify audited
  let tally ← unwrap (verify (packet 102))
  let [result] := tally.results | throw (IO.userError "expected one contest")
  let [(group,totals)] := result.groups | throw (IO.userError "expected one group")
  unless result.contest.val == "city" && result.unknown.isEmpty && group.ballots == 2 &&
      totals == [1,1] && tally.anchored.log.checkpoint.size == 14 do
    throw (IO.userError "wrong published result")
  for (index,reason) in [(105,"tally.combine"),(108,"proof.share"),(111,"proof.share"),
      (114,"tally.quorum"),(117,"row.signature"),(120,"log.fingerprint"),
      (126,"tally.quorum"),(129,"tally.range"),(132,"tally.range")] do
    refused (verify (packet index)) reason
  refused (verify ⟨f 123,[row 103,row 124]⟩) "tally.rows"
  refused (verify ⟨f 95,[]⟩) "tally.rows"
  refused (verify ⟨f 102,[]⟩) "log.root"
  refused (verify ⟨f 102,[row 106]⟩) "log.root"
  refused (verify ⟨f 102,[⟨f 103,f 107⟩]⟩) "row.body-digest"
  refused (verify ⟨f 102,List.replicate 257 (row 103)⟩) "limits.exceeded"
  let nobody := closed 135 [38,41,136,138] [43,46,137,139]
  let empty ← unwrap (Lifecycle.verify d expected nobody)
  let zero ← unwrap (Tally.verify empty (packet 140))
  let [out] := zero.results | throw (IO.userError "empty contest missing")
  unless out.contest.val == "city" && out.groups.isEmpty && empty.counted.isEmpty do
    throw (IO.userError "unexpected contribution to empty contest")
  refused (Tally.verify empty (packet 102)) "log.root"
  refused (verify (packet 140)) "log.root"
  IO.println "Witnessed integer tally verified [1,1] and an empty contest. Changed totals, shares and histories refused."
