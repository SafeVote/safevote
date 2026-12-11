import SafeVote.Format2.AdmissionReport

/-! Check the complete original roll in witnessed test evidence against an
    independently supplied, ordered list of approved leaf and credential bytes.
    The caller is responsible for obtaining those approvals independently. -/
namespace SafeVote.Format2.ApprovedRoster
open Profile

def maxBytes := 4 + 2 * DefinitionWire.maxBytes

open PacketReader in
private def parse : Reader (Bytes × List (Bytes × Bytes)) := do
  let evidence ← frame DefinitionWire.maxBytes
  let s ← get
  unless s.input.size - s.pos ≤ DefinitionWire.maxBytes do throw "limits.exceeded"
  let n ← count 64
  let expected ← many n (do return (← frame headerLimit, ← frame headerLimit))
  let s ← get
  unless s.pos == s.input.size do throw "invalid-wire"
  return (evidence, expected)

def read (input : Bytes) : Check (Bytes × List (Bytes × Bytes)) := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  return (← parse.run {input, remaining := maxBytes}).1

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let req ← read input
  let x ← AdmissionWire.read req.1
  let _ ← AdmissionReport.verify .test pin code x
  require (x.roll == req.2) "roll.mismatch"
  return "{\"check\":\"matched\"}"

/-- Every original authenticated registration, in order, matches its supplied
    approved pair, including registrations with no ballot. -/
theorem check_ok {mode : UInt32} {definitionPin electionCode input : Bytes} {output : String}
    (ok : check mode definitionPin electionCode input = .ok output) :
    mode = 0 ∧ output = "{\"check\":\"matched\"}" ∧ ∃ pin code req x,
      DefinitionReport.digest definitionPin = .ok pin ∧
      DefinitionReport.digest electionCode = .ok code ∧ read input = .ok req ∧
      AdmissionWire.read req.1 = .ok x ∧
      ∃ v : AdmissionReport.Checked .test pin code x,
        AdmissionReport.verify .test pin code x = .ok v ∧
        v.index.roster.map (fun r => r.pair) = req.2 := by
  unfold check at ok
  obtain ⟨_, test, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨pin, pinned, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨code, election, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨req, parsed, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨x, decoded, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨v, checked, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, same, returned⟩ := Checked.bind_ok.mp ok
  exact ⟨eq_of_beq (Checked.require_ok.mp test), (Checked.pure_ok.mp returned).symm,
    pin, code, req, x, pinned, election, parsed, decoded, v, checked,
    v.index.ordered.trans (eq_of_beq (Checked.require_ok.mp same))⟩

end SafeVote.Format2.ApprovedRoster
