import SafeVote.Format2.Contribution

/-! Isolated evidence join for the county workload. Each selected reference
addresses one public log position in a different order from the roster. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def count := 48898

private def ballot (i : Nat) : Canvass.Ballot :=
  ⟨fixed 32 i, fixed 32 (count+i), count-1-i⟩

private def item (i : Nat) : LockedLog.Earlier := ⟨word i, .empty, [word (i+1)]⟩

private def checkHit (table : SumInput.EvidenceTable) (b : Canvass.Ballot) (expected : Nat) :
    IO Unit := do
  let some (found, evidence) := SumInput.evidenceAt table b
    | throw (IO.userError "missing evidence")
  unless found == b && evidence.header == word expected && evidence.parts == [word (expected+1)] do
    throw (IO.userError "evidence reordered or substituted")

def main : IO Unit := do
  let indices := List.range count
  let pairs := indices.reverse.map fun i => (ballot i,item i)
  let t ← IO.monoMsNow
  let table := SumInput.indexEvidence pairs
  unless table.size == count do throw (IO.userError "wrong indexed ballot count")
  let built := (← IO.monoMsNow) - t
  let u ← IO.monoMsNow
  for i in indices do checkHit table (ballot i) i
  let elapsed := (← IO.monoMsNow) - u

  let b := ballot 10
  let changedHandle := {b with handle := (ballot 11).handle}
  let changedTracker := {b with tracker := (ballot 12).tracker}
  let changedPosition := {b with position := (ballot 13).position}
  let small := SumInput.indexEvidence
    [(b,item 1),(changedTracker,item 2),(b,item 3),(changedHandle,item 4),(changedPosition,item 5)]
  checkHit small b 1
  checkHit small changedTracker 2
  checkHit small changedHandle 4
  checkHit small changedPosition 5
  unless (SumInput.evidenceAt small (ballot 11)).isNone do throw (IO.userError "missing reference accepted")
  IO.println s!"48,898 ordered ballot evidence lookups matched. indexMs={built} lookupMs={elapsed}; duplicate, colliding fields and missing reference checked."
