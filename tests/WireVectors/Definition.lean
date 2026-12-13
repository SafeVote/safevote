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

private def atPath (v : Value) (path : List Nat) : IO Value := do
  match path with
  | [] => return v
  | i :: rest =>
    let .array fields := v | throw (IO.userError "expected array in fixture")
    let some part := fields[i]? | throw (IO.userError s!"missing fixture field {i}")
    atPath part rest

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
  for (name, path, replacement) in [
      ("dangling-option", [9,0,4,0,1,0], Value.text "missing"),
      ("duplicate-option-id", [8,0,9,1,0], .text "yes"),
      ("zero-votes", [8,0,5], .uint 0),
      ("guardian-affiliation", [10,5,1,1,3], .text "east")] do
    WireVectors.refuse ("definition." ++ name) "definition.invalid"
      (readEpoch (← replace value path replacement))
  for (name, cipher) in [("unknown-cipher", "unknown-cipher"), ("reserved-cipher", "commit")] do
    WireVectors.refuse ("definition." ++ name) "definition.registry"
      (readEpoch (← replace value [8,0,11] (.text cipher)))
  let ranked ← replace value [8,0,4] (.text "borda")
  let ranked ← replace ranked [8,0,7] (.uint 2)
  let ranked ← replace ranked [8,0,12] (.text "open")
  let ranked ← replace ranked [8,0,13] (.array [.text "city-mix"])
  let ranked ← replace ranked [8,0,14] (.array [.text "tw-rows"])
  let ranked ← replace ranked [8,0,15] (.array [.text "borda", .array []])
  WireVectors.refuse "definition.ranked-core" "class.unsupported" (readEpoch ranked)
  let cap := SafeVote.Format2.Definition.profileCaps.contests
  WireVectors.refuse "definition.declared-contest-limit" "limits.exceeded"
    (readEpoch (← replace value [11,11,0] (.uint (cap + 1).toUInt64)))
  let city ← atPath value [8,0]
  let city ← replace city [12] (.text "open")
  let city ← replace city [13] (.array [.text "city-mix"])
  let city ← replace city [14] (.array [.text "tw-rows"])
  let library ← replace city [0] (.text "library")
  let shared ← replace value [8] (.array [city, library])
  let shared ← replace shared [9,0,4] (.array [
    .array [.text "city", .array [.text "no", .text "yes"]],
    .array [.text "library", .array [.text "no", .text "yes"]]])
  let shared ← replace shared [11,11,0] (.uint 2)
  let shared ← replace shared [11,11,2] (.uint 4)
  let openView := fun defn =>
    let raw := Cbor.encode defn
    SafeVote.Format2.Definition.read SafeVote.Format2.Definition.openPreviewCaps .test
      (ContestProof.digest raw) raw
  let _ ← WireVectors.accept "shared-mix.good" (openView shared)
  -- Only tw-rows is registered. The second algorithm also violates the registry.
  WireVectors.refuse "shared-mix.reserved-algorithm" "definition.registry"
    (openView (← replace shared [8,1,14,0] (.text "hash-only")))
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

  let witnessPath := [10,3,0,0,1,1]
  let .bytes witnessKey ← atPath next.checked.value witnessPath
    | throw (IO.userError "expected witness row key")
  let some first := witnessKey[0]? | throw (IO.userError "empty witness key")
  let changedWitness ← replace next.checked.value witnessPath (.bytes (witnessKey.set! 0 (first ^^^ 1)))
  let ⟨newWitness, _⟩ ← unwrap (readEpoch changedWitness)
  WireVectors.refuse "effects.replaced-witness-key" "amend.field"
    (DefinitionEffects.verify old.fields newWitness.fields effects)
  let yes ← atPath value [8,0,9,0]
  let fewer ← replace value [8,0,9] (.array [yes])
  let fewer ← replace fewer [9,0,4,0,1] (.array [.text "yes"])
  let ⟨one, _⟩ ← unwrap (readEpoch fewer)
  let expanded ← replace next.checked.value [3,1] (.array [.bytes one.pin.val])
  let ⟨two, _⟩ ← unwrap (readEpoch expanded)
  let _ ← WireVectors.accept "options.good" (DefinitionEffects.verify one.fields two.fields
    [(.of "city", .of "void")])
  WireVectors.refuse "options.count-new-option" "amend.contests"
    (DefinitionEffects.verify one.fields two.fields effects)

  let amendment ← field lines 5
  let stale ← field lines 40
  let successor := [(← field lines 6, nextRaw)]
  let scan := fun entries => DefinitionTimeline.scan old code 7 entries successor
  let _ ← WireVectors.accept "state.good" (scan [stale, amendment])
  WireVectors.refuse "state.old-ballot-after-first-amendment" "ballot.state" (scan [amendment, stale])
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
