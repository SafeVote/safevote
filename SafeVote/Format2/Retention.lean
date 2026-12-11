import SafeVote.Format2.Disposition

/-! # Retention of a completed scheduled rehearsal

The office keeps the entire record through both signed deadlines, including
the named second. The last phase permits review, never automatic destruction.
A clock reading is a host observation, not evidence about the clock. -/
namespace SafeVote.Format2.Retention
open Profile
open Lean (Json toJson)

inductive Phase where
  | serving | custody | review

def phase (published archived now : Nat) : Phase :=
  if now ≤ published then .serving else if now ≤ archived then .custody else .review

variable {published archived now : Nat}

theorem serving_iff : phase published archived now = .serving ↔ now ≤ published := by
  unfold phase
  split <;> simp_all <;> split <;> simp_all

theorem custody_iff : phase published archived now = .custody ↔
    published < now ∧ now ≤ archived := by
  unfold phase
  split
  · simp; omega
  · split <;> simp_all [Nat.not_le]

theorem review_iff (ordered : published ≤ archived) :
    phase published archived now = .review ↔ archived < now := by
  unfold phase
  split
  · simp [Nat.not_lt.mpr (Nat.le_trans (by assumption) ordered)]
  · split <;> simp_all [Nat.not_le]

/-- Use the signed definition in force at the canvass close. The amended
    supervisor supports only a single cited extension of closing time. -/
private def source (pin code : Digest) (record : Bytes) : Check (Cbor.Value × Close.Body) := do
  if record.extract 0 4 == "SVX1".toUTF8 then
    let v ← AmendedTally.read .test pin code record
    ScheduleReview.singleExtension v.closed.audit
    return (v.closed.audit.timeline.view.current.checked.value, v.closed.certified.voting.body)
  let v ← TallyReport.read .test pin code record
  return (v.definition.value, v.closed.voting.body)

/-- A big-endian Unix second precedes the entire signed record. The host
    checks the returned voting boundary against the separately held summary. -/
def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  require (input.size > 8) "invalid-wire"
  let some now := Log.stamp (input.extract 0 8) | throw "invalid-wire"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let (definition, prior) ← source pin code (input.extract 8 input.size)
  let .array fields := definition | throw "definition.invalid"
  let some metadata := fields[4]? | throw "definition.invalid"
  let (opens, closes, _) ← Definition.metadata metadata
  require (20 < opens) "class.unsupported"
  let some (Cbor.Value.array policy) := fields[11]? | throw "definition.invalid"
  let some (Cbor.Value.array [.uint pub, .uint archive]) := policy[10]? | throw "definition.invalid"
  require (closes ≤ pub && pub ≤ archive && archive.toNat ≤ Log.maxNumber) "definition.invalid"
  require (closes.toNat ≤ now) "still-open"
  let label := match phase pub.toNat archive.toNat now with
    | .serving => "public"
    | .custody => "archive"
    | .review => "review"
  return (Json.mkObj [("size", toJson prior.size.toNat),
    ("root", toJson (Hash.Sha256.Hex.encode prior.root.val)),
    ("publicUntil", toJson pub.toNat), ("archiveUntil", toJson archive.toNat),
    ("phase", toJson label)]).compress

end SafeVote.Format2.Retention
