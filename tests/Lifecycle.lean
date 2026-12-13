import SafeVote.Format2.SumInput

/-! An independently signed three-registration election. Recreate the
    public evidence with node tests/generate-views.ts --fixed-vectors --closed. -/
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
  let lines ← IO.FS.lines "tests/fixtures/closed.txt"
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
  let [full,vote,reject,cure,bar,close,vBody,rBody,cBody,bBody,endBody,
       shakeNote,sv,svBody,sc,scBody,badNote,badEnd,badBody] := (fields.drop 37).take 19
    | throw (IO.userError "missing lifecycle evidence")
  let assemble := fun (checkpoint : Bytes) (entries bodies : List Bytes) =>
    Lifecycle.Input.mk {x with note := checkpoint, rows := x.rows ++ entries.map (fun e => ⟨e,none⟩)} bodies
  let packet := fun n v vb c cb =>
    assemble n [v,reject,cure,bar,c] [vb,rBody,cBody,bBody,cb]
  let plain := packet full vote vBody close endBody
  let fingerprinted := packet shakeNote sv svBody sc scBody
  let verify := Lifecycle.verify d expected
  let tracker := (← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ h2)).id.val
  let owner := (← unwrap (Roll.readLeaf west)).handle.val
  let cell : SumGroups.Cell := ⟨.of "ward",.of "voter"⟩
  let city : Cbor.Token := .of "city"
  for (input,prints) in [(plain,0),(fingerprinted,1)] do
    let result ← unwrap (verify input)
    unless result.voting.body.size == 11 && result.canvass.body.size == 15 &&
        result.record.decisions.length == 3 && result.record.ballots.length == 3 &&
        result.voting.fingerprints.length == prints && result.canvass.fingerprints.length == prints &&
        result.votingUnknown.isEmpty && result.canvassUnknown.isEmpty &&
        result.counted == [⟨owner, tracker, 10⟩] do
      throw (IO.userError "wrong closed selection")
    let sum ← unwrap (SumInput.verify result city [⟨[cell],1⟩])
    unless sum.inputs.map SumInput.Contribution.part == [part2] do
      throw (IO.userError "voided or withdrawn part included")
    refused (SumInput.verify result city [⟨[cell],2⟩]) "tally.group"
  refused (verify (packet badNote sv svBody badEnd badBody)) "log.fingerprint"
  refused (Audit.verify d expected plain.snapshot) "close.order"
  refused (verify ⟨x,[]⟩) "close.order"
  refused (verify {plain with bodies := plain.bodies.dropLast}) "row.missing"
  refused (verify {plain with bodies := plain.bodies ++ [vBody]}) "encoding.shape"
  refused (verify {plain with bodies := [vBody,cBody,rBody,bBody,endBody]}) "row.body-digest"
  refused (verify {plain with bodies := List.replicate 257 .empty}) "limits.exceeded"
  refused (verify {plain with bodies := [zeros (4*1024*1024)]}) "limits.exceeded"
  -- Each alternative carries its own valid witnessed checkpoint. These
  -- tests must reach the lifecycle checks rather than fail on a stale root.
  let [both,endEntry,bothBody,ay,byes,an,bno] := fields.drop 95
    | throw (IO.userError "wrong closed fixture length")
  let together ← unwrap (verify (assemble both [vote,endEntry] [vBody,bothBody]))
  let group : SumGroups.Group := ⟨[cell],2⟩
  let sum ← unwrap (SumInput.verify together city [group])
  unless together.counted.map Canvass.Ballot.position == [10,9] &&
      sum.inputs.map SumInput.Contribution.part == [part2,part3] &&
      sum.outputs == [[⟨num ay,num byes⟩,⟨num an,num bno⟩]] do
    throw (IO.userError "opposite display orders changed the encrypted products")
  refused (SumInput.verify together city []) "tally.group"
  refused (SumInput.verify together city [group,group]) "tally.group"
  refused (SumInput.verify together (.of "unknown") [group]) "tally.rows"
  refused (SumInput.verify together city (List.replicate 65 group)) "limits.exceeded"
  refused (SumInput.verify together city [⟨List.replicate 65 cell,2⟩]) "limits.exceeded"
  let cases : List (Nat × List Nat × String) := [
    (68,[77],"close.order"), (69,[38],"close.order"), (70,[77,79],"close.order"),
    (71,[81,19,83],"close.order"), (72,[38,39,40,41,42,85],"close.order"),
    (73,[38,62,87],"decision.target"), (74,[38,60,89],"decision.signature"),
    (75,[56,91],"close.root"), (76,[58,93],"close.quorum")]
  for (checkpoint,indices,reason) in cases do
    let start := if checkpoint == 71 then x.rows.dropLast else x.rows
    let entries := indices.map fun i => RollPrefix.Row.mk fields[i]! none
    let bodies := (indices.filter (· != 19)).map fun i => fields[i + (if i ≤ 42 then 5 else 1)]!
    refused (verify ⟨{x with note := fields[checkpoint]!, rows := start ++ entries},bodies⟩) reason
  IO.println "Both signed closes, voter and ballot decisions, SHAKE fingerprints, selection and encrypted group products passed."
