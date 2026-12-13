import CurveProof
import Lean.Util.CollectAxioms

/-! Keep the statement pinned to the executable suite. Collect every
    axiom transitively used by the proof, including imported lemmas. -/

example : SafeVote.Profile.P384.suite.Laws := CurveProof.P384.laws

open Lean in
run_cmd do
  let allowed := [``propext, ``Classical.choice, ``Quot.sound]
  for root in [``CurveProof.P384.laws, ``CurveProof.P384.equiv] do
    let used ← collectAxioms root
    let extra := used.filter (!allowed.contains ·)
    unless extra.isEmpty do
      throwError "{root} depends on unapproved axioms {extra}"
    logInfo m!"{root} uses {used}"
