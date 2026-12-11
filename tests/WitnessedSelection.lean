import SafeVote.Reconcile.ChannelInventory
import SafeVote.Format2.TallyReport

/-! Test the private inventory against a signed, closed rehearsal.
    The test fixture uses synthetic grant intervals and receipt times. -/
open SafeVote SafeVote.Format2 SafeVote.Reconcile SafeVote.Reconcile.Selection

private def digest (s : String) : IO Digest := do
  let some b := Hash.Sha256.Hex.decode? s | throw (IO.userError "invalid digest")
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "incorrect digest length")

private def checked {α : Type} : Except String α → IO α
  | .ok a => pure a
  | .error reason => throw (IO.userError reason)

private def refuse {α : Type} (result : Except String α) (expected : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"accepted, expected {expected}")
  | .error e => unless e == expected do throw (IO.userError s!"got {e}, expected {expected}")

private def label : Channel → String
  | .remote => "remote" | .mail => "mail" | .inPerson => "in-person"
  | .backup => "backup" | .provisional => "provisional"

private def nonremote (election person : String) (ch : Channel) (serial : Nat) : Submission :=
  let name := label ch
  let mark := Profile.power Profile.g (channels.idxOf ch * 2 + serial)
  ⟨⟨election, name ++ "-" ++ toString serial, person, "ward", "west", ch,
    name ++ "-grant", 10, serial, 10 + serial⟩, [⟨Profile.g,mark⟩,⟨Profile.g,1⟩]⟩

private def witness (ch : Channel) (line : String) : IO ChannelInventory.Witness := do
  let [key,hash,signature] := line.splitOn " " | throw (IO.userError "invalid source")
  let some sig := Hash.Sha256.Hex.decode? signature | throw (IO.userError "invalid signature")
  return ⟨ch,(← digest key).val,(← digest hash).val,sig⟩

private def cross {caps : Definition.Caps} {pin code : Digest} {raw : Profile.Bytes}
    {d : Definition.Checked caps .test pin raw} {x : Lifecycle.Input}
    (view : Lifecycle.Checked d code x) (anchor : WitnessedSelection.Head)
    (remote : Snapshot) (person : String) : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/channel-inventories.txt"
  unless lines.size == 35 do throw (IO.userError "expected seven closed inventories")
  for i in [:7] do
    let [rotation, layout, verdict, expected] := lines[i*5]!.splitOn " "
      | throw (IO.userError "invalid channel scenario")
    let some first := rotation.toNat? | throw (IO.userError "invalid priority")
    let offices := ChannelInventory.offices
    let order := channels.drop first ++ channels.take first
    let sparse := layout == "sparse"
    let election := remote.plan.election
    let extraGrants := offices.map fun ch =>
      {token := label ch ++ "-grant", person, channel := ch, since := 10, untilTime := 20 : Grant}
    let plan := {remote.plan with precedence := order, grants := remote.plan.grants ++ extraGrants}
    let officeRows := offices.flatMap fun ch =>
      if sparse && (ch == .backup || ch == .provisional) then []
      else if ch == .mail then [nonremote election person ch 1, nonremote election person ch 2]
      else [nonremote election person ch 1]
    let reviews := if sparse then [] else ["a","b"].map fun reviewer =>
      {election, ballot := "provisional-1", person, reviewer, approve := verdict == "accept",
       reason := "checked" : Review}
    let s := {remote with submissions := remote.submissions ++ officeRows, plan, reviews}
    let some winner := s.submissions.find? (fun a => a.row.id == expected)
      | throw (IO.userError "missing independent expected winner")
    let c : Claim := ⟨s,[expected],winner.vector⟩
    let sources ← offices.zipIdx.mapM fun (ch, j) => witness ch lines[i*5+j+1]!
    let run := ChannelInventory.verify view anchor
    let _ ← checked (run sources s c)
    if i == 0 then
      let [old, latest] := remote.submissions | throw (IO.userError "missing remote fixture")
      let [mailOld, mailNew, inPerson, backup, hold] := officeRows
        | throw (IO.userError "missing office fixture")
      let changed := fun (rs : List Submission) (why : String) => do
        let t := {s with submissions := rs}
        refuse (run sources t {c with inventory := t}) why
      let localOnly := fun (rs : List Submission) => do
        let t := {s with submissions := rs}
        let _ ← checked (Selection.verify t {c with inventory := t})
        pure ()
      -- Both changes preserve the effective row and product in private selection.
      localOnly ([latest] ++ officeRows)
      localOnly (remote.submissions ++ [mailNew,inPerson,backup,hold])
      changed ([latest] ++ officeRows) "unwitnessed-inventory"
      changed ([old,old,latest] ++ officeRows) "unwitnessed-inventory"
      changed (remote.submissions ++ [mailNew,inPerson,backup,hold]) "unwitnessed-channel"
      changed (remote.submissions ++ [mailOld,mailOld,mailNew,inPerson,backup,hold]) "unwitnessed-channel"
      changed (remote.submissions ++ [mailOld,mailNew,nonremote election person .mail 3,inPerson,backup,hold]) "unwitnessed-channel"
      changed (remote.submissions ++ [mailNew,mailOld,inPerson,backup,hold]) "unwitnessed-channel"
      changed (remote.submissions ++ [{mailOld with vector := mailNew.vector},mailNew,inPerson,backup,hold]) "unwitnessed-channel"
      changed (remote.submissions ++ [inPerson,mailOld,mailNew,backup,hold]) "channel-order"
      refuse (run sources s {c with ids := [mailNew.row.id]}) "wrong-selection"
      refuse (run sources s {c with aggregate := mailNew.vector}) "wrong-aggregate"
      let amended := {s with plan := {plan with precedence := channels.reverse}}
      refuse (run sources amended {c with inventory := amended}) "unwitnessed-channel"
      let reviewed := {s with reviews := reviews.map (fun r => {r with approve := false})}
      refuse (run sources reviewed {c with inventory := reviewed}) "unwitnessed-channel"
      let [m,n,b,p] := sources | throw (IO.userError "missing witness")
      refuse (run [m,n,b] s c) "missing-or-extra-channel"
      refuse (run [m,m,b,p] s c) "missing-or-extra-channel"
      refuse (run [m,n,b,p,p] s c) "missing-or-extra-channel"
      refuse (run [m,{n with publicKey := m.publicKey},b,p] s c) "reused-witness-key"
      refuse (run [{m with signature := n.signature},n,b,p] s c) "unwitnessed-channel"
      refuse (run [{m with finalDigest := b.finalDigest},n,b,p] s c) "unwitnessed-channel"
      refuse (ChannelInventory.verify view {anchor with size := anchor.size + 1} sources s c)
        "wrong-checkpoint"
    if sparse then
      -- An absent book still needs an independently retained signed empty close.
      refuse (run (sources.take 2) s c) "missing-or-extra-channel"
  IO.println "Seven independently signed inventory fixtures cover five channels and competing priorities."

def main : IO Unit := do
  let dir := "examples/sv2/rehearsal/"
  let definition := (← IO.FS.readFile (dir ++ "definition.txt")).trimAscii.toString
  let election := (← IO.FS.readFile (dir ++ "election.txt")).trimAscii.toString
  let code ← digest election
  let view ← checked (TallyReport.read .test (← digest definition) code
    (← IO.FS.readBinFile (dir ++ "record.svt")))
  let root ← digest "979643109c7f0609ae1f42773251e18b958e312eb648b22c642ac8ddbd082365"
  let anchor : WitnessedSelection.Head := ⟨12,root.val⟩
  let [first,last] := view.base.snapshot.ballots | throw (IO.userError "expected two admissions")
  let [contest] := view.definition.election.contests | throw (IO.userError "expected one contest")
  let [a] := first.parts | throw (IO.userError "missing first vector")
  let [b] := last.parts | throw (IO.userError "missing last vector")
  -- Changing the source to match a substituted losing vector fails
  -- at admission replay, before any private selection is possible.
  let snapshot := {view.base.snapshot with ballots := [{first with parts := [b]},last]}
  refuse (Lifecycle.verify view.definition code {view.base with snapshot})
    "ballot.part"
  -- Independently fixed identifiers from positions 7 and 9, across the
  -- credential change at 8. Only the ciphertexts are read from the parts.
  let person := "00000000000000000000000000000000000000000000000000000000000004d2"
  let k := "fe5b94a651c566a8834c748ae1e1fc16468bffcc0ebdde2f60aabcbe5ecc146e"
  let l := "dbaa518bfcfbca34c2393549d8d45b0293a190f45d0f159ab8011b4c2a332353"
  let id1 := "539081ca6b6c4fd5f8cf14ff2c6e3901b77d4a8b6baf7fb00546f757daa5ece1"
  let id2 := "f1c02b157f54a1550a895abc6fbf9eb2b0539a3c2904ec903e13645356cbe42e"
  let plan : Plan :=
    ⟨election, "priority", 10, 20, [.remote, .mail, .inPerson, .backup, .provisional],
     ["a","b"], [⟨person,"ward","west",true⟩],
     [⟨k,person,.remote,10,15⟩, ⟨l,person,.remote,15,20⟩]⟩
  let old : Submission := ⟨⟨election,id1,person,"ward","west",.remote,k,10,1,11⟩,
    ← checked (SumAggregate.read contest.shape a)⟩
  let new : Submission := ⟨⟨election,id2,person,"ward","west",.remote,l,15,2,16⟩,
    ← checked (SumAggregate.read contest.shape b)⟩
  let s : Snapshot := ⟨definition,"ward","west",2,plan,[old,new],[]⟩
  let c : Claim := ⟨s,[id2],new.vector⟩
  let run := WitnessedSelection.verify view.closed
  let _ ← checked (run anchor s c)
  -- Alter both the independent inventory and the submitted claim. The
  -- private model alone accepts these changes, including a missing loser.
  let dishonest := fun (t : Snapshot) => do
    let proposal := {c with inventory := t}
    let _ ← checked (Selection.verify t proposal)
    refuse (run anchor t proposal) "unwitnessed-inventory"
  dishonest {s with submissions := [new]}
  dishonest {s with submissions := [new,old]}
  dishonest {s with submissions := [{old with vector := new.vector},new]}
  dishonest {s with submissions := [{old with row := {old.row with id := "invented"}},new]}
  dishonest {s with submissions := [{old with row := {old.row with serial := 3}},new]}
  dishonest {s with
    plan := {plan with grants := [⟨"substitute",person,.remote,10,15⟩,
      ⟨l,person,.remote,15,20⟩]},
    submissions := [{old with row := {old.row with token := "substitute"}},new]}
  let altered := fun (t : Snapshot) => refuse (run anchor t {c with inventory := t})
  altered {s with submissions := [old,old,new]} "unwitnessed-inventory"
  altered {s with submissions := [{old with row := {old.row with person := "other"}},new]}
    "unwitnessed-inventory"
  altered {s with definition := election} "invalid-context"
  altered {s with plan := {plan with election := definition}} "invalid-context"
  altered {s with district := "other"} "invalid-context"
  altered {s with style := "absent"} "unsupported-inventory"
  altered {s with width := 1} "invalid-width"
  refuse (run {anchor with root := code.val} s c) "wrong-checkpoint"
  refuse (run {anchor with size := 11} s c) "wrong-checkpoint"
  refuse (run anchor s {c with ids := [id1]}) "wrong-selection"
  refuse (run anchor s {c with aggregate := old.vector}) "wrong-aggregate"
  cross view.closed anchor s person
  IO.println "Witnessed private inventory covers both admissions and only the new vector wins."
