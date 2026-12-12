import WireVectors.Check
import SafeVote.Format2.AdmissionWindow

namespace WireVectors.Intake
open SafeVote.Format2.AdmissionWindow

/-- The locked schedule is already available on this path. A missing lock
    prevents reaching it. A rollback inside the window is a separate gate. -/
def run : IO Unit := do
  let w : Window := ⟨100, 110, by decide⟩
  let _ ← accept "intake.at-opening" (checkTime w 100)
  let _ ← accept "intake.last-open-second" (checkTime w 109)
  refuse "intake.before-opening" "intake.not-open" (checkTime w 99)
  refuse "intake.at-closing" "intake.closed" (checkTime w 110)
  refuse "intake.after-closing" "intake.closed" (checkTime w 111)
  -- An earlier official observation remains in range but cannot authorize
  -- a fresh reservation after a larger high-water mark has been retained.
  let _ ← accept "intake.in-range-after-rollback" (checkTime w 106)
  let rollback := reserve w 107 106 true true false
  unless !rollback.allowed && rollback.high == 107 do
    throw (IO.userError "a stale clock reading changed the reservation decision")

end WireVectors.Intake
