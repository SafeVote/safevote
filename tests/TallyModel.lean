import SafeVote.Core

/-! Direct checks of the plaintext tally model. -/
open SafeVote

private def mayor : Contest := ⟨"mayor", ["ash", "elm"], 1⟩
private def council : Contest := ⟨"council", ["north", "south", "west"], 2⟩
private def demo : Manifest := ⟨"demo", [mayor, council]⟩

private def ballot (id : String) (kind : Disposition) (m c : List String) : Record :=
  ⟨"demo", id, kind, [⟨"mayor", m⟩, ⟨"council", c⟩]⟩

private def b1 := ballot "b1" .cast ["ash"] ["south", "west"]
private def b2 := ballot "b2" .cast [] ["south"]
private def b3 := ballot "b3" .challenged ["elm"] ["north"]

private def check (label : String) (records : List Record) (cast challenged : Nat)
    (ash elm north south west : Nat) : IO Unit := do
  let expected := [("mayor", [("ash", ash), ("elm", elm)]),
    ("council", [("north", north), ("south", south), ("west", west)])]
  match checkBatch demo records with
  | .error e => throw (IO.userError s!"{label} refused with {e}")
  | .ok batch =>
    let result := tally batch
    unless result.election == "demo" && result.cast == cast && result.challenged == challenged &&
        result.contests.map (fun c => (c.contest, c.counts)) == expected do
      throw (IO.userError s!"{label} expected {cast} cast, {challenged} challenged, {repr expected}, got {repr result}")

private def refuse (m : Manifest) (rs : List Record) (expected : String) : IO Unit := do
  match checkBatch m rs with
  | .error e => unless e == expected do
      throw (IO.userError s!"expected {expected}, got {e}")
  | .ok _ => throw (IO.userError s!"expected {expected}, accepted {repr m} with {rs.length} records")

private def domainChecks : IO Unit := do
  let sample := [b1, b2, b3]
  refuse {demo with id := ""} sample "invalid-manifest"
  refuse {demo with contests := []} sample "invalid-manifest"
  for changed in [{mayor with id := "council"}, {mayor with limit := 0},
      {mayor with limit := 3}, {mayor with options := []}, {mayor with options := ["a", "a"]}] do
    refuse {demo with contests := [changed, council]} sample "invalid-manifest"
  refuse demo [b1, {b2 with id := "b1"}, b3] "duplicate-record"
  refuse demo [b1, b2, {b3 with id := "b1"}] "duplicate-record"
  for changed in [{b1 with election := "other"}, {b1 with id := String.ofList (List.replicate 65 'x')},
      {b1 with answers := []},
      {b1 with answers := [⟨"council", ["ash"]⟩, ⟨"council", ["south", "west"]⟩]},
      ballot "b1" .cast ["ash", "elm"] ["south", "west"],
      ballot "b1" .cast ["ash"] ["west", "west"],
      ballot "b1" .cast ["north"] ["south", "west"]] do
    refuse demo [changed, b2, b3] "invalid-ballot"
  let extra := {b2 with answers := [⟨"mayor", []⟩, ⟨"council", []⟩, ⟨"other", []⟩]}
  refuse demo [b1, extra, b3] "invalid-ballot"

private def shuffle (xs : List α) : IO (List α) := do
  let mut a := xs.toArray
  for i in [1:a.size] do
    a := a.swapIfInBounds i (← IO.rand 0 i)
  return a.toList

-- Increment a separate counter for each mark as we generate it. The two
-- contests have disjoint option names. Only the model sees the shuffled batch.
private def randomized (trial : Nat) : IO Unit := do
  let size ← IO.rand 0 49
  let mut records := []
  let mut counts : Std.HashMap String Nat := {}
  let mut cast := 0
  for i in [:size] do
    let kind : Disposition := if (← IO.rand 0 1) == 0 then .cast else .challenged
    let m := (← shuffle mayor.options).take (← IO.rand 0 mayor.limit)
    let c := (← shuffle council.options).take (← IO.rand 0 council.limit)
    if kind == .cast then
      cast := cast + 1
      for name in m ++ c do
        counts := counts.insert name (counts.getD name 0 + 1)
    records := ballot (toString i) kind m c :: records
  let total := fun name => counts.getD name 0
  check s!"trial {trial}" (← shuffle records) cast (size - cast)
    (total "ash") (total "elm") (total "north") (total "south") (total "west")

def main : IO Unit := do
  check "example" [b1, b2, b3] 2 1 1 0 0 2 1
  domainChecks
  check "empty" [] 0 0 0 0 0 0 0
  let full := (List.range 1024).map fun i => ballot (toString i) .cast [] []
  check "full" full 1024 0 0 0 0 0 0
  refuse demo (full ++ [ballot "1024" .cast [] []]) "batch-limit"
  -- Size is checked before duplicate IDs.
  refuse demo (full ++ [ballot "0" .cast [] []]) "batch-limit"
  IO.setRandSeed 784
  for i in [:40] do randomized i
  IO.println "Plaintext tally model passed the example, domain refusals, batch limits and 40 randomized tallies."
