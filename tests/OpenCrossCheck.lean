import SafeVote.Format2.OpenCrossCheck

open SafeVote SafeVote.Format2

private def result (groups : List (List Nat)) : Tally.Result :=
  ⟨.of "city", groups.map (fun cols => (⟨[], 1⟩, cols)), []⟩

private def check (totals : List Nat) (groups : List (List Nat)) : String :=
  match OpenCrossCheck.verify totals (result groups) with
  | .ok _ => "accepted"
  | .error reason => reason

def main : IO Unit := do
  let cases := [
    ("group sums", [5,3,2], [[2,0,1],[3,3,1]], "accepted"),
    ("empty partition", [0,0,0], [], "accepted"),
    ("nonzero without groups", [0,1,0], [], "tally.cross-check"),
    ("same grand total, different columns", [3,5,2], [[2,0,1],[3,3,1]], "tally.cross-check"),
    ("short last group", [5,3,1], [[2,0,1],[3,3]], "tally.cross-check"),
    ("long first group", [5,3], [[2,0,0],[3,3]], "tally.cross-check"),
    ("empty group vector", [0,0], [[]], "tally.cross-check"),
    ("addition does not wrap", [0], [[2^64-1],[1]], "tally.cross-check")]
  for (name, totals, groups, expected) in cases do
    let actual := check totals groups
    unless actual == expected do throw (IO.userError s!"{name}: expected {expected}, got {actual}")
  IO.println s!"Checked {cases.length} open and homomorphic column comparisons."
