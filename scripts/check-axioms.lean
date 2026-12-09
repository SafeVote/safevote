import Lean
import SafeVote

/-! Every theorem and definition under `SafeVote` may rest on Lean's three
standard axioms and on nothing else. A new `axiom`, a `sorry` or a
`native_decide` anywhere beneath a SafeVote declaration fails this check.

Run with `lake env lean scripts/check-axioms.lean`. `make proofs` does. -/

open Lean Elab Command

namespace AxiomCheck

/-- The axioms Lean's own library uses for ordinary classical mathematics. -/
def allowed : List Name := [``propext, ``Classical.choice, ``Quot.sound]

/-- The axioms each constant visited so far depends on. -/
abbrev Seen := Std.HashMap Name (Array Name)

/-- The axioms `name` depends on. Each constant is visited once across all calls. -/
partial def axiomsOf (env : Environment) (name : Name) : StateM Seen (Array Name) := do
  if let some known := (← get).get? name then return known
  -- Mark first, so that a constant met again below itself is not entered twice.
  modify (·.insert name #[])
  let some info := env.find? name | return #[]
  let mut found : Array Name := #[]
  if info matches .axiomInfo _ then found := found.push name
  let mut used := info.type.getUsedConstants
  if let some value := info.value? (allowOpaque := true) then
    used := used ++ value.getUsedConstants
  for dependency in used do
    for a in ← axiomsOf env dependency do
      if !found.contains a then found := found.push a
  modify (·.insert name found)
  return found

/-- Fails unless every SafeVote declaration depends on allowed axioms only. -/
elab "#check_safevote_axioms" : command => do
  let env ← getEnv
  let names := env.constants.fold (init := #[]) fun acc name _ =>
    if (`SafeVote).isPrefixOf name then acc.push name else acc
  let mut seen : Seen := {}
  let mut offenders : Array (Name × Array Name) := #[]
  for name in names do
    let (found, next) := (axiomsOf env name).run seen
    seen := next
    let extra := found.filter (!allowed.contains ·)
    if !extra.isEmpty then offenders := offenders.push (name, extra)
  if names.size < 100 then
    throwError "only {names.size} SafeVote declarations were found: the check did not see the library"
  unless offenders.isEmpty do
    let shown := offenders.toList.take 20 |>.map fun (name, extra) => m!"{name}: {extra}"
    throwError "{offenders.size} SafeVote declarations rest on other axioms:\n{MessageData.joinSep shown "\n"}"
  logInfo m!"{names.size} SafeVote declarations rest only on propext, Classical.choice and Quot.sound"

end AxiomCheck

#check_safevote_axioms
