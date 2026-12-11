import SafeVote.Reconcile.WitnessedSelection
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
  IO.println "Witnessed private inventory covers both admissions and only the new vector wins."
