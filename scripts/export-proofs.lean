import LeanExport.Basic

/-! Export specific theorem roots and their full dependencies from the built library.
    Used by check-independent-kernel.py. No elaboration of the proofs here. -/
open Lean LeanExport

private def roots : List Name := [
  `SafeVote.Profile.q_prime,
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
  `SafeVote.Reconcile.WitnessedSelection.Checked.aggregate
]

def main (args : List String) : IO Unit := do
  let [counts] := args | throw (IO.userError "Expected a counts file")
  initSearchPath (← findSysroot)
  let env ← importModules #[{module := `SafeVote}] {}
  unless !roots.isEmpty && roots.eraseDups == roots do
    throw (IO.userError "Empty or repeated proof roots")
  for n in roots do
    let some (.thmInfo _) := env.find? n | throw (IO.userError s!"Missing theorem {n}")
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
    IO.FS.writeFile counts s!"{roots.length} {seen.size}\n"
