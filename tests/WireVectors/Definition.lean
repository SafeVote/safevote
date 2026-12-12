import SafeVote.Format2.DefinitionTimeline
import WireVectors.Check

namespace WireVectors.Definition
open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor

private def unwrap {α : Type} : Except String α → IO α
  | .ok x => pure x
  | .error err => throw (IO.userError err)

private def field (lines : Array String) (i : Nat) : IO Bytes := do
  let some line := lines[i]? | throw (IO.userError s!"missing amendment fixture field {i}")
  let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError s!"bad base64 in field {i}")
  return raw

private def digest (raw : Bytes) : IO Digest := do
  if h : raw.size = 32 then return ⟨raw, h⟩
  throw (IO.userError "expected a 32-byte fixture digest")

/-- Overwrite one existing CBOR field without changing its enclosing arrays. -/
private def replace (v : Value) (path : List Nat) (newValue : Value) : IO Value := do
  match path with
  | [] => return newValue
  | i :: rest =>
    let .array xs := v | throw (IO.userError "expected an array in amendment fixture")
    let some x := xs[i]? | throw (IO.userError s!"missing field {i} in amendment fixture")
    return .array (xs.set i (← replace x rest newValue))

private def readEpoch (v : Value) :=
  let raw := Cbor.encode v
  DefinitionTimeline.epoch .test (ContestProof.digest raw) raw

def run : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/definition-amend.txt"
  let oldRaw ← field lines 0
  let oldPin ← digest (← field lines 1)
  let code ← digest (← field lines 2)
  let nextRaw ← field lines 3
  let ⟨old, _⟩ ← WireVectors.accept "definition.good" (DefinitionTimeline.epoch .test oldPin oldRaw)
  let value := old.checked.value
  WireVectors.refuse "definition.wrong-mode" "definition.invalid"
    (readEpoch (← replace value [2] (.text "live")))
  WireVectors.refuse "definition.unregistered-credential" "definition.registry"
    (readEpoch (← replace value [11,8,0] (.text "unregistered-credential")))
  let cap := SafeVote.Format2.Definition.profileCaps.contests
  WireVectors.refuse "definition.declared-contest-limit" "limits.exceeded"
    (readEpoch (← replace value [11,11,0] (.uint (cap + 1).toUInt64)))
  -- The integer profile has no preset attachment reader. A present, well-shaped
  -- digest exercises that exact class boundary.
  WireVectors.refuse "definition.attached-preset" "class.unsupported"
    (readEpoch (← replace value [11,12] (.array [.bytes oldPin.val])))

  let ⟨next, _⟩ ← unwrap (DefinitionTimeline.epoch .test (ContestProof.digest nextRaw) nextRaw)
  let _ ← WireVectors.accept "history.good" (DefinitionHistory.verify next.checked [oldRaw])
  let skipped ← replace next.checked.value [3,0] (.uint (next.number + 1))
  let ⟨gap, _⟩ ← unwrap (readEpoch skipped)
  WireVectors.refuse "history.skipped-version" "definition.history"
    (DefinitionHistory.verify gap.checked [oldRaw])

  let effects : DefinitionEffects.Effects := [(.of "city", .of "count")]
  let _ ← WireVectors.accept "effects.good" (DefinitionEffects.verify old.fields next.fields effects)
  WireVectors.refuse "effects.omitted-contest" "amend.contests"
    (DefinitionEffects.verify old.fields next.fields [])
  let changed ← replace next.checked.value [4,0] (.text "other-election")
  let ⟨newId, _⟩ ← unwrap (readEpoch changed)
  WireVectors.refuse "effects.changed-election-id" "amend.field"
    (DefinitionEffects.verify old.fields newId.fields effects)

  let entry ← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ (← field lines 5))
  let body ← field lines 6
  let a := old.checked.election.authorities
  match valid : Authorities.validate a with
  | .error reason => throw (IO.userError reason)
  | .ok _ =>
    let advance := fun n => DefinitionTimeline.advance a valid code old n entry body nextRaw
    let _ ← WireVectors.accept "amendment.good" (advance 0)
    WireVectors.refuse "amendment.wrong-sequence" "amend.chain" (advance 1)

end WireVectors.Definition
