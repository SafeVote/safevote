import CurveRows.Admission
import CurveRows.Commit
import CurveRows.Final
import CurveRows.Ballot
import CurveRows.Count
import CurveRows.Versions
import CurveRows.Lock
import CurveRows.Changes
import CurveRows.Votes
import CurveRows.Results
import CurveRows.Check
import CurveRows.Intake

def main : IO Unit := do
  for c in ← CurveRows.contexts "tests/fixtures/curve-rows.txt"
      "7e0e27298274f1c5eeb68ba41a31bb4ec00a085d91d06c3b35ea0d1addee0e5b" do
    CurveRows.guardianCommit c
    CurveRows.guardianFinal c
    CurveRows.lock c
    CurveRows.changes c
    CurveRows.ballot c
    CurveRows.votes c
    CurveRows.count c
    CurveRows.versions c
    CurveRows.results c
    CurveRows.check c
    CurveRows.intake c
  IO.println "Verified fifteen signed row types under both election codes and refused substitutions."
  CurveRows.admission
