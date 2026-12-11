import LeanExport.Basic

/-! Export public theorem roots and their full dependencies from the built library.
    Used by check-independent-kernel.py. No elaboration of the proofs here. -/
open Lean LeanExport

private def required : List Name := [
  `SafeVote.Profile.q_prime,
  `SafeVote.Profile.g_order,
  `SafeVote.Format2.Tally.GroupEvidence.honest_total,
  `SafeVote.Format2.AdmissionWindow.reserve_iff,
  `SafeVote.Format2.AdmissionWindow.freeze_iff,
  `SafeVote.Format2.AdmissionWindow.retained_cutoff,
  `SafeVote.Format2.TestCheckpoint.prepare_ok,
  `SafeVote.Format2.TestCheckpoint.checkPart_ok,
  `SafeVote.Format2.CloseCommand.witnessRoster_ok,
  `SafeVote.Format2.CloseCommand.enrolledClose_ok,
  `SafeVote.Format2.DeviceAssignment.check_ok,
  `SafeVote.Format2.ObserverSignature.verify_ok,
  `SafeVote.Format2.ObserverHistory.check_ok,
  `SafeVote.Format2.Pending.checkPair_ok,
  `SafeVote.Format2.Pending.relation_classified,
  `SafeVote.Format2.Pending.Checked.exact_receipt,
  `SafeVote.Format2.Pending.Checked.displaced_excludes,
  `SafeVote.Format2.Pending.compatible_displacement,
  `SafeVote.Format2.Dispute.slotConflict_iff,
  `SafeVote.Format2.Agreement.agrees_iff,
  `SafeVote.Format2.Lifecycle.Checked.counted_iff_last,
  `SafeVote.Format2.Tally.Checked.once,
  `SafeVote.Format2.Tally.Checked.turnout,
  `SafeVote.Format2.Tally.Checked.atGroup,
  `SafeVote.Format2.Tally.GroupEvidence.authenticated,
  `SafeVote.Format2.Tally.GroupEvidence.guardian,
  `SafeVote.Format2.Tally.GroupEvidence.column,
  `SafeVote.Format2.SumAggregate.aggregate_ok,
  `SafeVote.Reconcile.WitnessedSelection.Checked.source,
  `SafeVote.Reconcile.WitnessedSelection.Checked.coverage,
  `SafeVote.Reconcile.WitnessedSelection.Checked.aggregate,
  `SafeVote.Format2.AmendedTally.Checked.atGroup,
  `SafeVote.Format2.AmendedTally.GroupEvidence.honest_total,
  `SafeVote.Format2.AmendedTally.GroupEvidence.ciphertext,
  `SafeVote.Format2.AmendedTally.SignedInput.binding,
  `SafeVote.Format2.AmendedTally.GroupEvidence.unique,
  `SafeVote.Format2.AmendedTally.Checked.turnout,
  `SafeVote.Format2.AmendedTally.Checked.once,
  `SafeVote.Format2.SignedBallot.Checked.both,
  `SafeVote.Format2.SignedBallot.Checked.pinned,
  `SafeVote.Format2.ContestProof.verify_sealed,
  `SafeVote.Format2.ContestProof.Scope.forced,
  `SafeVote.Format2.SumShares.Scope.forced,
  `SafeVote.Format2.Readiness.Checked.extract,
  `SafeVote.Format2.AmendedTally.GroupEvidence.guardian,
  `SafeVote.Format2.Tally.Checked.group_partition,
  `SafeVote.Format2.ContestProof.sealPart_accepted_portable,
  `SafeVote.Format2.CompleteDraft.signed,
  `SafeVote.Format2.DraftPresentation.Position.interactive,
  `SafeVote.Format2.GuardianProof.Checked.special_soundness
]

def main (args : List String) : IO Unit := do
  let [counts] := args | throw (IO.userError "Expected a counts file")
  initSearchPath (← findSysroot)
  let env ← importModules #[{module := `SafeVote}] {}
  unless required.length ≥ 50 && required.eraseDups == required do
    throw (IO.userError "Missing or repeated required roots")
  let publicTheorems := env.constants.fold (init := #[]) fun acc n info =>
    match info with
    | .thmInfo _ =>
      if (`SafeVote).isPrefixOf n && !isPrivateName n && !n.isInternal then acc.push n else acc
    | _ => acc
  -- Upstream Hash.Sha256.Fast.round_abs exhausts nanoda 0.4.17's stack.
  -- Keep checking this refinement under Lean. Never admit it as an axiom.
  let omitted := `SafeVote.ElectionGuard.electionHash_spec
  unless publicTheorems.contains omitted do
    throw (IO.userError s!"Revisit obsolete exclusion {omitted}")
  let roots := (publicTheorems.filter (· != omitted)).qsort Name.lt
  unless roots.size ≥ 3002 && roots.size + 1 == publicTheorems.size do
    throw (IO.userError s!"Unexpected independent root count {roots.size} of {publicTheorems.size}")
  for n in required do
    unless roots.contains n do throw (IO.userError s!"Missing required theorem {n}")
  IO.eprintln s!"Lean alone checks {omitted} because nanoda overflows on Hash.Sha256.Fast.round_abs"
  -- As in LeanExport.dumpEnv, with an independent count at end of export.
  LeanExport.M.run env do
    initState env
    dumpMetadata
    for n in roots do
      modify fun st => {st with noMDataExprs := {}}
      dumpConstant n
    let seen := (← get).visitedConstants
    unless roots.all seen.contains do throw (IO.userError "Incomplete export")
    (← IO.getStdout).flush
    IO.FS.writeFile counts s!"{roots.size} {seen.size}\n"
