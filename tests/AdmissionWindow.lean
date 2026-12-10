import SafeVote.Format2.AdmissionWindow

/-! Replay the bounded clock domain from specs/admission-window.qnt. -/
open SafeVote.Format2.AdmissionWindow

private def window : Window := ⟨1, 3, by decide⟩

private def flag : String → Option Bool
  | "true" => some true
  | "false" => some false
  | _ => none

private def second (s : String) : Option UInt64 := do
  let n ← s.toNat?
  guard (n ≤ 3)
  return n.toUInt64

private def readDecision (line : String) : Option Decision := do
  match line.splitOn " " with
  | ["reserve", current, vacant, frozen, high, now] =>
    return reserve window (← second high) (← second now) (← flag current) (← flag vacant) (← flag frozen)
  | ["freeze", pending, frozen, high, now] =>
    return freeze window (← second high) (← second now) (← flag pending) (← flag frozen)
  | _ => none

def main (args : List String) : IO Unit := do
  for line in args do
    let some d := readDecision line | throw (IO.userError "invalid clock decision")
    IO.println s!"{d.high} {d.allowed}"
