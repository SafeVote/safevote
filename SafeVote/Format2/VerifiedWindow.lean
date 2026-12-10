import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.AdmissionWindow

/-! Read the schedule only from a verified pre-close history. A credential
    reissue changes the roll, not the election definition. Applying a later
    definition requires a separate decision about when its rules take effect. -/
namespace SafeVote.Format2.AdmissionWindow
open Profile

variable {mode : Definition.Mode} {pin code : Digest} {x : AdmissionWire.Input}

/-- The input carries evidence of the lock, witnessed history and roll replay.
    No caller-supplied calendar fields enter the decision. -/
def fromChecked (v : AdmissionReport.Checked mode pin code x) : Check Window := do
  unless v.timeline.view.changes.isEmpty do throw "class.unsupported"
  let .array (_ :: _ :: _ :: _ :: metadata :: _) := v.timeline.start.checked.value
    | throw "definition.invalid"
  let (opens, closes, _) ← Definition.metadata metadata
  if h : opens < closes then return ⟨opens, closes, h⟩
  else throw "definition.invalid"

theorem unamended (v : AdmissionReport.Checked mode pin code x) {w : Window}
    (ok : fromChecked v = .ok w) : v.timeline.view.changes = [] := by
  cases h : v.timeline.view.changes with
  | nil => rfl
  | cons _ _ =>
    rw [fromChecked, h] at ok
    contradiction

end SafeVote.Format2.AdmissionWindow
