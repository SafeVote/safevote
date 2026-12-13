import SafeVote.Reconcile.Selection

/-! A fixed reconciliation profile for two synthetic voters and three witnessed rows.
    Each private schedule assigns a distinct grant to each public row in witness order. -/
namespace SafeVote.Reconcile.Hidden
open Profile

private structure Slot where
  grant : Grant
  serial : Nat
  received : Nat

private def slotsFor (person : String) : List Slot :=
  [⟨⟨person ++ "-old", person, .remote, 100, 140⟩, 4294967295, 139⟩,
   ⟨⟨person ++ "-new", person, .remote, 140, 200⟩, 1, 140⟩]

private def grants : List Slot := slotsFor "a" ++ slotsFor "b"

private def plan : Plan :=
  ⟨"hidden-test", "remote-auto", 100, 200, channels, ["east","west"],
    [⟨"a","ward","style",true⟩, ⟨"b","ward","style",true⟩], grants.map Slot.grant⟩

/-- Lexicographic order. The slot numbers denote A-old, A-new, B-old and B-new. -/
def schedules : List (List Nat) :=
  let ids := List.range 4
  ids.flatMap fun first =>
    (ids.erase first).flatMap fun second =>
      ((ids.erase first).erase second).map fun third => [first,second,third]

private def selected (slots : List Nat) (rows : List (List Cipher)) :
    Except String (List Selection.Submission) := do
  unless schedules.contains slots do throw "invalid-schedule"
  unless rows.length == 3 && rows.all (fun row => row.length == 2) do throw "invalid-vector"
  let submissions ← (slots.zip rows).zipIdx.mapM fun ((slot,vector),index) => do
    let some s := grants[slot]? | throw "invalid-schedule"
    let g := s.grant
    let r : Return := ⟨plan.election, toString index, g.person, "ward", "style", g.channel, g.token,
      g.since, s.serial, s.received⟩
    return (⟨r,vector⟩ : Selection.Submission)
  let batch ← Reconcile.check plan (submissions.map Selection.Submission.row) []
  let snapshot : Selection.Snapshot := ⟨"hidden-test", "ward", "style", 2, plan, submissions, []⟩
  return Selection.winners snapshot batch

/-- Public inputs are subgroup-checked once by the calling verifier. -/
def candidate (slots : List Nat) (rows : List (List Cipher)) : Except String (List Cipher) := do
  let effective ← selected slots rows
  return Columns.combine 2 (effective.map Selection.Submission.vector)

/-- Private test inspection. These are zero-based public row positions, ordered as witnessed. -/
def selectedRows (slots : List Nat) : Except String (List Nat) := do
  let effective ← selected slots (List.replicate 3 (List.replicate 2 ⟨1,1⟩))
  effective.mapM fun s => match s.row.id.toNat? with
    | some index => .ok index
    | none => .error "invalid-return-id"

end SafeVote.Reconcile.Hidden
