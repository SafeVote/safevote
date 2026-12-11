import LeanExport.Basic

/-! Export public theorem roots and their full dependencies from the built library.
    Used by check-independent-kernel.py. No elaboration of the proofs here. -/
open Lean LeanExport

private def required : List Name := [
  `SafeVote.Format2.RosterApproval.verify_ok,
  `SafeVote.Format2.Recording.Witnessed.readHead_eq,
  `SafeVote.Cbor.tokenByte_eq_class,
  `SafeVote.Format2.DraftMemory.valid_iff,
  `SafeVote.Format2.DraftMemory.copy_exact,
  `SafeVote.Format2.DraftMemory.review_exact,
  `SafeVote.Format2.DraftMemory.finish_success,
  `SafeVote.Format2.DraftMemory.finish_refused,
  `SafeVote.Format2.ContestProof.built_bytes_binary,
  `SafeVote.Format2.DraftChoices.Mapped.parts_size,
  `SafeVote.Format2.CompleteDraft.Candidate.field_sizes,
  `SafeVote.Format2.DraftSession.StoredReview.swap_exact,
  `SafeVote.Format2.DraftSession.finish_candidate,
  `SafeVote.Format2.DraftSession.finish_bound,
  `SafeVote.Format2.DraftMemory.review_finish_exact,
  `SafeVote.Format2.DraftMemory.select_finish_exact,
  `SafeVote.Format2.DraftMemory.finish_submitted,
  `SafeVote.Format2.DraftMemory.submission_size,
  `SafeVote.Format2.DraftMemory.finish_fits,
  `SafeVote.Format2.DraftMemory.finish_exact,
  `SafeVote.Format2.ChoiceName.equal_prepare,
  `SafeVote.Format2.DraftChoices.columns_eq,
  `SafeVote.Format2.DraftChoices.columns_complete,
  `SafeVote.Format2.DraftChoices.Mapped.rowWork,
  `SafeVote.Format2.DraftChoices.Mapped.totalWork,
  `SafeVote.ElectionGuard.electionHash_spec,
  `SafeVote.Profile.FixedWords.cofactor_fits,
  `SafeVote.Profile.FixedWords.cofactor_wide,
  `SafeVote.Profile.FixedWords.cofactor_power_eq,
  `SafeVote.Profile.FixedWords.assemble_cofactor_power,
  `SafeVote.Profile.Scalar256.isZero_iff,
  `SafeVote.Profile.Scalar256.select_val,
  `SafeVote.Profile.Scalar256.fromDigest_val,
  `SafeVote.Profile.Scalar256.add_val,
  `SafeVote.Profile.Scalar256.sub_val,
  `SafeVote.Profile.Scalar256.mul_val,
  `SafeVote.Profile.Scalar256.mul_schedule,
  `SafeVote.Profile.Scalar256.mul_prefix,
  `SafeVote.Profile.Scalar256.ofMark_val,
  `SafeVote.Profile.ScalarProduct.product_fits,
  `SafeVote.Profile.ScalarProduct.product_eq,
  `SafeVote.Profile.ScalarProduct.assemble_product,
  `SafeVote.Profile.ScalarWords.word_at,
  `SafeVote.Profile.ScalarWords.words_eq,
  `SafeVote.Profile.ScalarWords.assemble_power,
  `SafeVote.Profile.NativeScalarWords.word_at,
  `SafeVote.Profile.NativeScalarWords.load_eq,
  `SafeVote.Profile.NativeScalarWords.assemble_load,
  `SafeVote.Profile.NativeScalarWords.assemble_power,
  `SafeVote.Profile.NativeScalarWords.assemble_product,
  `SafeVote.Format2.ContestRandomness.aggregate_eq_reference,
  `SafeVote.Format2.ContestProof.liftedDraw_eq,
  `SafeVote.Profile.Scalar256.selectEq_eq,
  `SafeVote.Format2.SimulationScan.scan_eq,
  `SafeVote.Format2.SimulationScan.scan_sims,
  `SafeVote.Format2.SimulationScan.simulated_eq,
  `SafeVote.Format2.ContestRandomness.binary_style_cost,
  `SafeVote.Format2.ContestProof.Scope.fixedChallenge_val,
  `SafeVote.Format2.ContestProof.proveFixed_eq_reference,
  `SafeVote.Format2.ContestProof.prove_eq_reference,
  `SafeVote.Format2.ContestRandomness.prepare_labels,
  `SafeVote.Format2.ContestProof.proveFixed_ignores_candidate,
  `SafeVote.Format2.ContestProof.selection_responses,
  `SafeVote.Format2.ContestProof.limit_responses,
  `SafeVote.Profile.Reduce256.reduce_correct,
  `SafeVote.Profile.Reduce256.reduce_size,
  `SafeVote.Format2.Nonce.derive_eq_reference,
  `SafeVote.Format2.Nonce.prepare_eq_reference,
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
  `SafeVote.Format2.ObserverHistory.assess_ok,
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
  `SafeVote.Format2.ContestProof.sealPart_response_wire,
  `SafeVote.Format2.DraftSession.finish_part_bindings,
  `SafeVote.Format2.DraftPresentation.Position.submitted_response,
  `SafeVote.Format2.Recording.Recorded.receipt,
  `SafeVote.Format2.Recording.record_readback,
  `SafeVote.Format2.DraftPresentation.Position.witnessed_response,
  `SafeVote.Format2.SubmissionWire.read_result,
  `SafeVote.Format2.SubmissionWire.finish_readback,
  `SafeVote.Format2.SubmissionWire.routed_input,
  `SafeVote.Format2.Recording.check_readback,
  `SafeVote.Format2.DraftPresentation.Position.recorded_response,
  `SafeVote.Format2.Recording.check_reviewed_append,
  `SafeVote.Format2.Pending.Checked.reviewed_append,
  `SafeVote.Format2.Recording.Witnessed.check_prefix,
  `SafeVote.Format2.Recording.check_prefix,
  `SafeVote.Format2.SignedBallot.Checked.same_attachments,
  `SafeVote.Format2.Dispute.consistent_row,
  `SafeVote.Format2.Disposition.eligible_successor,
  `SafeVote.Format2.Pending.Checked.final_response,
  `SafeVote.Format2.DraftPresentation.Position.final_response,
  `SafeVote.Format2.DraftPresentation.Position.reviewed_total,
  `SafeVote.Format2.Definition.parse_shape_sources,
  `SafeVote.Format2.DraftPresentation.Position.reviewed_total_pinned,
  `SafeVote.Format2.AmendedTally.Checked.saved_part,
  `SafeVote.Format2.AmendedDispute.consistent_selected,
  `SafeVote.Format2.AmendedDispute.selected_part,
  `SafeVote.Format2.DraftPresentation.Position.reviewed_amended_total,
  `SafeVote.Format2.AmendedTally.GroupEvidence.option_at,
  `SafeVote.Format2.AmendedTally.View.reported_option,
  `SafeVote.Format2.AmendedDispute.reviewed_epoch,
  `SafeVote.Format2.DraftPresentation.Position.reviewed_amended_option,
  `SafeVote.Format2.Tally.marked_column,
  `SafeVote.Format2.Tally.GroupEvidence.total_with_mark,
  `SafeVote.Format2.ContestProof.sealPart_accepted_portable,
  `SafeVote.Format2.CompleteDraft.signed,
  `SafeVote.Format2.DraftPresentation.Position.interactive,
  `SafeVote.Format2.GuardianProof.Checked.special_soundness
]

def main (args : List String) : IO Unit := do
  let [counts] := args | throw (IO.userError "Expected a counts file")
  initSearchPath (← findSysroot)
  let env ← importModules #[{module := `SafeVote}] {}
  unless required.length ≥ 152 && required.eraseDups == required do
    throw (IO.userError "Missing or repeated required roots")
  let publicTheorems := env.constants.fold (init := #[]) fun acc n info =>
    match info with
    | .thmInfo _ =>
      if (`SafeVote).isPrefixOf n && !isPrivateName n && !n.isInternal then acc.push n else acc
    | _ => acc
  let roots := publicTheorems.qsort Name.lt
  unless roots.size ≥ 3220 do
    throw (IO.userError s!"Unexpected independent root count {roots.size}")
  for n in required do
    unless roots.contains n do throw (IO.userError s!"Missing required theorem {n}")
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
