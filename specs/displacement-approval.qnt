// Proposal in docs/spec/interrupted-recovery.md, not an intake policy.
// One case, one handle, two callers racing for the same approval and
// one possible handoff while the exact reservation is pending.
// A binds the exact signed void-earlier amendment AND the new credential.
// All other case fields are fixed. Evidence, signatures, consent, a ruling
// and current copies are externally checked facts, never inferred here.
// Both polls start open at 198. The scheduled poll closes at 200. The
// manual poll needs an explicit freeze, independent of approval expiry.
// Time is an observed, nondecreasing floor. Clock recovery is modeled separately.
module displacementApproval {
  type State = {
    manual: bool, frozen: bool, finding: str, decision: str, expires: int, now: int, context: str,
    callers: int, reserved: str, phase: str, fresh: bool, event: str,
    // The approval names "old" throughout. An empty writer is a durable fence.
    writer: str, committedBy: str,
    // Observations only. A resume is never a new use. Record which writer
    // acted and whether acknowledgment used the required evidence.
    uses: int, recoveredBy: str, checked: bool,
  }
  var s: State
  action start(manual: bool): bool = s' = {
    manual: manual, frozen: false, finding: "", decision: "", expires: 0, now: 198, context: "current",
    callers: 0, reserved: "", phase: "", fresh: false, event: "init",
    writer: "old", committedBy: "", uses: 0, recoveredBy: "", checked: false,
  }
  action init = any { start(false), start(true) }
  val refused = { ...s, event: "refused" }
  val current = s.context == "current" and s.writer == "old"
  // No primary result, live commit, interrupted commit, retained exact
  // extension, then independent acknowledgment. Only the last permits release.
  val acknowledged = s.phase == "acknowledged"
  val inWindow = s.manual or s.now < 200
  val timely = inWindow and s.now < s.expires

  // "displaced" means compatible verified histories, both exact prefixes
  // of the writer, with displacement in at least one. "fork" includes a
  // split AFTER a shared ballot. All non-local review requirements, including
  // two decisions on the identical case, must also hold.
  action approve(finding: str, reviewed: bool, expiry: int, loose: bool): bool =
    s' = if (s.decision == "" and current and not(s.frozen) and reviewed and
             s.now < expiry and (s.manual or expiry <= 200) and
             (finding == "displaced" or (loose and Set("fork","absent").contains(finding))))
      { ...s, finding: finding, decision: "approved", expires: expiry, event: "approve" }
      else refused
  action advance(value: int): bool = all {
    s.now < value, s' = { ...s, now: value, event: "time" },
  }
  // Each label is one way the approved context can cease to match before
  // reservation. A new review is out of scope.
  action change(reason: str): bool = all {
    current, not(s.frozen), s.reserved == "", s' = { ...s, context: reason, event: "change" },
  }
  // Freeze and reservation serialize. An inspected approval is not yet
  // pending work. A pending amendment makes freeze refuse. Resolve it
  // separately, then retry freeze at the resulting head (manualDrainTest).
  // One transition abstracts intent through acknowledgment. Guarded intake
  // already refuses all retries from intent. A fresh ballot reservation is
  // the end of this model's voting path.
  action freeze(early: bool): bool = all {
    s.context == "current", s.writer != "", not(s.frozen), not(s.fresh), s.manual or s.now >= 200,
    s' = if (s.reserved == "" or (acknowledged and s.decision == "used") or
             (early and not(acknowledged)))
      { ...s, frozen: true, event: "freeze" } else refused,
  }
  // The two callers have indistinguishable permissions. Both can pass
  // the same initial check before either acquires the recording lock.
  action inspect =
    s' = if (s.decision == "approved" and current and not(s.frozen) and timely and s.callers < 2)
      { ...s, callers: s.callers + 1, event: "inspect" } else refused
  action reserve(packet: str, weak: str): bool = all {
    s.callers > 0,
    val locked = s.decision == "approved" and current and s.reserved == ""
    val exact = packet == "A" or weak == "substitute"
    val caller = { ...s, callers: s.callers - 1 }
    s' = if (exact and (locked or weak == "cached") and (timely or weak == "time") and
             (not(s.frozen) or weak == "frozen"))
      { ...caller, decision: "used", reserved: packet, event: "reserve",
        uses: if (s.uses == 0) 1 else 2 }
      else { ...caller, event: "refused" },
  }
  action restart = s' = { ...s, callers: 0, event: "restart",
    phase: if (s.phase == "live") "paused" else s.phase }
  // Retained reservation or verified result survives a journal restore.
  // Losing all independent copies together is outside this model.
  action restore(prior: str): bool = all {
    s.reserved != "", s.decision == "used",
    s' = { ...s, callers: 0, decision: prior, event: "restore" },
  }
  // The surviving authority serializes an effective fence with recovery.
  // The old writer's inspected callers may remain, but the successor
  // inherits the exact pending work, never an unused approval. sameHead
  // and packet represent independently verified evidence at promotion.
  action fence = all {
    current, s.reserved != "", not(acknowledged), not(s.frozen),
    s' = { ...s, writer: "", event: "fence" },
  }
  action promoteCopy(sameHead: bool, packet: str, ignoreCommit: bool): bool = all {
    s.writer == "",
    s' = if (sameHead and packet == s.reserved and packet == "A" and
             s.decision == "used" and (s.phase == "" or ignoreCommit))
      { ...s, writer: "new", event: "promote" } else refused,
  }
  action promote(sameHead: bool, packet: str): bool = promoteCopy(sameHead,packet,false)

  // A fresh primary commit consumes the matching pending slot but does
  // not change the independent journal yet. After a commit this operation
  // can only read an acknowledged result. It cannot sign or repair a gap.
  pure def authorized(x: State, writer: str, weak: str): bool =
    writer != "" and (writer == x.writer or (weak == "unfenced" and writer == "old")) and
    (x.decision == "used" or weak == "journal")
  action recoverAs(writer: str, packet: str, weak: str): bool = {
    val commit = s.phase == ""
    val lookup = acknowledged or (weak == "release" and not(commit))
    s' = if (authorized(s,writer,weak) and s.reserved != "" and
             ((commit and not(s.frozen)) or lookup) and
             (packet == s.reserved or weak == "substitute"))
      { ...s, reserved: packet, recoveredBy: writer,
        committedBy: if (commit) writer else s.committedBy,
        phase: if (commit) "live" else s.phase,
        event: if (commit) "commit" else "return" }
      else refused
  }
  action recover(packet: str, weak: str): bool = recoverAs("old",packet,weak)

  // A crash loses the live commit reply. A deliberate reconciliation by
  // the same writer must verify one exact extension of the retained prior,
  // including position, signed note, credential, pending intent and clock.
  // A crash after retaining that child leaves it available for rechecking.
  action retain(writer: str, packet: str, exact: bool): bool = all {
    s.phase == "paused",
    s' = if (authorized(s,writer,"") and writer == s.committedBy and
             packet == s.reserved and exact and not(s.frozen))
      { ...s, phase: "retained", recoveredBy: writer, event: "retain" } else refused,
  }
  // The ordinary live continuation uses its verified commit outcome.
  // Explicit recovery rechecks the retained child and the original prior
  // under lock. The authority CAS alone never releases a case result.
  action acknowledge(writer: str, packet: str, exact: bool, weak: str): bool = all {
    s.phase != "",
    val checked = exact and s.phase != "paused"
    s' = if (authorized(s,writer,weak) and writer == s.committedBy and not(s.frozen) and
             packet == s.reserved and (checked or (weak == "unchecked" and not(acknowledged))))
      { ...s, phase: "acknowledged", checked: checked, recoveredBy: writer,
        event: if (acknowledged) "confirmed" else "finish" }
      else refused,
  }
  action ack(writer: str): bool = acknowledge(writer,"A",true,"")

  // Separate ordinary intake. The disputed revision 1 was consumed and
  // cannot be used again. The witnessed amendment voids it but never resets
  // the revision. This action stops at a new reservation, before counting.
  action ballot(packet: str, weak: str): bool = all {
    s.finding == "displaced",
    s' = if (s.writer != "" and acknowledged and not(s.fresh) and packet == "new2" and
             (inWindow or weak == "time") and (not(s.frozen) or weak == "frozen"))
      { ...s, fresh: true, event: "ballot" } else refused,
  }

  action attempt(weak: str): bool = any {
    { nondet f = Set("displaced","absent","fork","seen","changed").oneOf()
      approve(f,true,200,weak == "absence") },
    approve("displaced",false,200,false), approve("displaced",true,199,false),
    approve("displaced",true,201,false), approve("displaced",true,0,false),
    freeze(weak == "early"),
    { nondet c = Set("head","credential","writer","pending","gap").oneOf()
      change(c) },
    advance(199), advance(200), advance(201), inspect, restart,
    reserve("A",weak), reserve("otherBytes",weak), reserve("otherKey",weak),
    restore("approved"), restore("missing"), restore("conflict"),
    fence, promote(false,"A"), promote(true,""), promote(true,"otherKey"),
    promoteCopy(true,"A",weak == "transfer"),
    { nondet w = Set("old","new").oneOf()
      nondet p = Set("A","otherBytes","otherKey").oneOf()
      any { recoverAs(w,p,weak), retain(w,p,true), acknowledge(w,p,true,weak) } },
    retain(s.writer,"A",false), acknowledge(s.writer,"A",false,weak),
    ballot("old1",""), ballot("new1",""), ballot("new2",weak),
  }
  action step = attempt("")
  action stepAbsence = attempt("absence")
  action stepCached = attempt("cached")
  action stepSubstitute = attempt("substitute")
  action stepJournal = attempt("journal")
  action stepTime = attempt("time")
  action stepFrozen = attempt("frozen")
  action stepEarlyFreeze = attempt("early")
  action stepUnfenced = attempt("unfenced")
  action stepEarlyRelease = attempt("release")
  action stepCommittedTransfer = attempt("transfer")
  action stepUncheckedAck = attempt("unchecked")

  invariant displacementRequired = s.decision == "" or s.finding == "displaced"
  invariant reviewedContext = s.event == "reserve" implies current
  invariant oneUse = s.uses <= 1
  invariant exactAmendment = s.reserved == "" or s.reserved == "A"
  val recovery = Set("commit","retain","finish","confirmed","return").contains(s.event)
  invariant decisionRequired = recovery implies s.decision == "used"
  invariant currentRecoveryWriter = recovery implies s.writer != "" and s.recoveredBy == s.writer
  invariant releaseAfterAck = s.event == "return" implies acknowledged
  invariant transferBeforeCommit = s.event == "promote" implies s.phase == ""
  invariant checkedAck = acknowledged implies s.checked
  invariant onTime = s.event == "reserve" implies timely
  invariant separateBallot = s.event == "ballot" implies acknowledged and inWindow
  invariant freezeStopsIntake = s.frozen implies not(Set("reserve","ballot").contains(s.event))
  invariant freezeWaits = s.event == "freeze" implies s.reserved == "" or acknowledged
  observation absenceApproved = s.finding == "absent"
  observation forkApproved = s.finding == "fork"
  observation doubleUse = s.uses == 2
  observation staleReview = s.event == "reserve" and s.context == "head"
  observation changedPacket = s.event == "commit" and s.reserved == "otherBytes"
  observation lostDecision = s.event == "finish" and s.decision == "approved"
  observation expiredReview = not(s.manual) and s.event == "reserve" and s.expires == 199 and s.now == 199
  observation inheritedTime = not(s.manual) and s.event == "ballot" and s.now >= 200
  observation manualExpiryIgnored = s.manual and s.event == "reserve" and s.now == s.expires
  observation frozenApproval = s.manual and s.frozen and s.event == "reserve" and timely
  observation frozenBallot = s.manual and s.frozen and s.event == "ballot" and timely
  observation frozePending = s.manual and s.event == "freeze" and s.reserved != "" and not(acknowledged)
  observation retiredFinish = s.event == "finish" and s.writer == "new" and s.recoveredBy == "old"
  observation retiredReturn = s.event == "return" and s.writer == "new" and s.recoveredBy == "old"

  observation unacknowledgedReturn = s.event == "return" and s.phase == "paused"
  observation transferredCommit = s.event == "promote" and s.committedBy == "old"
  observation uncheckedRecovery = s.event == "finish" and not(s.checked)

  run approved = start(false).then(approve("displaced",true,200,false))
  run checked = approved.then(inspect)
  run pending = checked.then(reserve("A",""))
  run raced = checked.then(inspect).then(reserve("A",""))
  run late = checked.then(advance(199)).then(reserve("A","")).then(advance(201))
    .then(recover("A","")).then(ack("old"))
  run findingsTest = start(false).then(approve("fork",true,200,false))
    .then(approve("absent",true,200,false)).then(approve("changed",true,200,false))
    .then(approve("seen",true,200,false)).then(approve("displaced",false,200,false))
    .expect(s.decision == "")
  run raceTest = raced.then(reserve("A","")).expect(s.uses == 1 and s.event == "refused")
    .then(restart).then(recover("otherBytes","")).expect(s.phase == "")
    .then(recover("A","")).then(ack("old")).then(restart).then(recover("A",""))
    .expect(s.event == "return" and s.uses == 1)
  run bytesTest = checked.then(reserve("otherBytes","")).then(inspect).then(reserve("otherKey",""))
    .expect(s.reserved == "" and s.uses == 0)
  run headTest = checked.then(change("head")).then(reserve("A","")).expect(s.event == "refused")
  run writerTest = checked.then(change("writer")).then(reserve("A","")).expect(s.event == "refused")
  run handoffTest = raced.then(fence).then(restart).then(advance(201))
    .then(promote(true,"A")).then(restart).then(recoverAs("new","A","")).then(ack("new"))
    .expect(s.event == "finish" and s.uses == 1 and s.recoveredBy == "new")
    .then(freeze(false)).then(restart).then(recoverAs("new","A",""))
    .expect(s.frozen and s.event == "return" and s.uses == 1)
  run wrongWriterTest = raced.then(recoverAs("new","A","")).expect(s.phase == "")
    .then(fence).then(recover("A","")).then(recoverAs("new","A","")).expect(s.phase == "")
    .then(promote(true,"A")).then(reserve("A","")).expect(s.event == "refused" and s.uses == 1)
    .then(recover("A","")).then(recoverAs("new","otherBytes","")).expect(s.phase == "")
    .then(recoverAs("new","A","")).then(ack("new")).then(recover("A",""))
    .expect(acknowledged and s.event == "refused" and s.recoveredBy == "new")
  run handoffMismatchTest = pending.then(fence).then(promote(false,"A")).then(promote(true,""))
    .then(promote(true,"otherKey")).expect(s.writer == "" and s.reserved == "A")
    .then(restore("approved")).then(promote(true,"A")).then(restart)
    .expect(s.writer == "" and s.uses == 1 and not(acknowledged))
  run promoted = pending.then(fence).then(promote(true,"A"))
  run committed = pending.then(recover("A","")).expect(s.phase == "live" and s.event == "commit")
  run paused = committed.then(restart).expect(s.phase == "paused" and s.decision == "used")
  run retained = paused.then(retain("old","A",true)).expect(s.phase == "retained")
  run reconcileTest = paused.then(advance(201)).then(ack("old")).expect(s.event == "refused")
    .then(recover("A","")).expect(s.event == "refused").then(freeze(false)).expect(not(s.frozen))
    .then(retain("old","A",true)).then(restart).then(recover("A","")).expect(s.event == "refused")
    .then(ack("old")).expect(s.event == "finish" and acknowledged)
    .then(restart).then(ack("old")).expect(s.event == "confirmed")
    .then(recover("A","")).expect(s.event == "return" and s.reserved == "A" and s.uses == 1)
  run reconcileMismatchTest = paused.then(retain("new","A",true)).then(retain("old","otherKey",true))
    .then(retain("old","A",false)).expect(s.phase == "paused")
    .then(retain("old","A",true)).then(ack("new")).then(acknowledge("old","otherBytes",true,""))
    .then(acknowledge("old","A",false,"")).expect(s.phase == "retained")
    .then(restore("approved")).then(ack("old")).expect(s.event == "refused" and s.uses == 1)
  run fencedCommitTest = committed.then(fence).then(ack("old")).then(restart)
    .then(retain("old","A",true)).then(promote(true,"A"))
    .expect(s.writer == "" and s.phase == "paused" and s.event == "refused")
  run fencedCopyTest = retained.then(fence).then(restart).then(ack("old")).then(promote(true,"A"))
    .expect(s.writer == "" and s.phase == "retained" and s.decision == "used")
  run successorRecoveryTest = promoted.then(recoverAs("new","A","")).then(restart)
    .then(retain("old","A",true)).expect(s.phase == "paused")
    .then(retain("new","A",true)).then(ack("new")).then(recoverAs("new","A",""))
    .expect(s.event == "return" and s.uses == 1 and s.committedBy == "new")
  run earlyReleaseTest = paused.then(recover("A","release")).expect(unacknowledgedReturn)
  run committedTransferTest = paused.then(fence).then(promoteCopy(true,"A",true))
    .expect(transferredCommit)
  run uncheckedAckTest = paused.then(acknowledge("old","A",false,"unchecked"))
    .expect(uncheckedRecovery)
  run unfencedTest = promoted.then(recover("A","unfenced"))
    .then(acknowledge("old","A",true,"unfenced")).expect(retiredFinish)
  run unfencedReturnTest = promoted.then(recoverAs("new","A","")).then(ack("new")).then(restart)
    .then(recover("A","unfenced")).expect(retiredReturn)
  run keyTest = checked.then(change("credential")).then(reserve("A","")).expect(s.event == "refused")
  run pendingTest = checked.then(change("pending")).then(reserve("A","")).expect(s.event == "refused")
  run freezeTest = checked.then(advance(200)).then(freeze(false)).expect(s.frozen)
    .then(reserve("A","")).expect(s.event == "refused")
  run gapTest = start(false).then(change("gap")).then(approve("displaced",true,200,false)).expect(s.decision == "")
  run rollbackTest = pending.then(restore("approved")).then(recover("A","")).expect(s.event == "refused")
    .then(inspect).then(reserve("A","")).expect(s.event == "refused" and s.uses == 1)
  run missingTest = pending.then(restart).then(restore("missing")).then(recover("A",""))
    .expect(s.phase == "")
  run conflictTest = pending.then(recover("A","")).then(ack("old")).then(restore("conflict")).then(recover("A",""))
    .expect(s.event == "refused")
  run expiryTest = start(false).then(approve("displaced",true,199,false)).then(inspect)
    .then(advance(199)).then(reserve("A","")).expect(s.event == "refused")
  run deadlineTest = checked.then(advance(200)).then(reserve("A","")).expect(s.event == "refused")
  run drainTest = late.expect(acknowledged and not(s.fresh)).then(ballot("new2",""))
    .expect(s.event == "refused" and not(s.fresh))
  run revisionTest = approved.then(ballot("old1","")).expect(s.event == "refused")
    .then(inspect).then(reserve("A","")).then(recover("A","")).then(ack("old"))
    .then(ballot("old1","")).then(ballot("new1","")).expect(not(s.fresh))
    .then(ballot("new2","")).expect(s.fresh)

  run manualApproved = start(true).then(approve("displaced",true,200,false))
  run manualChecked = manualApproved.then(inspect)
  run manualPending = manualChecked.then(reserve("A",""))
  run manualCommitTest = manualPending.then(recover("A","")).then(restart)
    .then(freeze(false)).then(ballot("new2","")).expect(not(s.frozen) and not(s.fresh))
    .then(retain("old","A",true)).then(freeze(false)).expect(not(s.frozen))
    .then(ack("old")).then(freeze(false)).expect(s.frozen and acknowledged)
  run manualHandoffTest = manualPending.then(fence).then(promote(true,"A"))
    .then(freeze(false)).expect(not(s.frozen)).then(advance(201))
    .then(recoverAs("new","A","")).then(ack("new")).then(ballot("new2",""))
    .expect(s.fresh and not(timely) and s.uses == 1)
  run explicitExpiryTest = start(true).then(approve("displaced",true,0,false))
    .expect(s.event == "refused" and s.decision == "")
  run scheduledExpiryBoundTest = start(false).then(approve("displaced",true,201,false))
    .expect(s.event == "refused" and s.decision == "")
  run manualExpiryTest = manualChecked.then(advance(200)).then(reserve("A",""))
    .expect(not(s.frozen) and s.event == "refused" and s.uses == 0)
  run manualFreezeRaceTest = manualChecked.then(freeze(false)).expect(timely and s.frozen)
    .then(reserve("A","")).expect(s.event == "refused" and s.uses == 0)
    .then(restart).then(inspect).expect(s.event == "refused" and s.callers == 0)
  run manualFreezeFirstTest = start(true).then(freeze(false))
    .then(approve("displaced",true,200,false)).expect(s.frozen and s.decision == "")
  run manualDrainTest = manualPending.then(freeze(false)).expect(not(s.frozen))
    .then(advance(201)).then(restart).then(recover("A","")).then(ack("old")).expect(acknowledged)
    .then(freeze(false)).then(restart).then(recover("A",""))
    .expect(s.frozen and s.event == "return" and s.uses == 1)
  run manualFreshTest = start(true).then(advance(200)).then(approve("displaced",true,201,false))
    .then(inspect).then(reserve("A","")).then(advance(201)).then(recover("A","")).then(ack("old"))
    .then(ballot("new2","")).expect(s.fresh and not(timely) and not(s.frozen))
  run manualFrozenBallotTest = manualPending.then(recover("A","")).then(ack("old")).then(freeze(false))
    .then(ballot("new2","")).expect(s.frozen and timely and not(s.fresh) and s.event == "refused")
}

// A closer look at the proposed handoff, ending at the first primary commit.
// The clock stays at 198. A backup was made just after the exact reservation
// spent the approval. It can still say "used" at the right head and position
// while missing later evidence. The independent progress and fence survive.
module displacementHandoff {
  import displacementApproval.*

  // "bare" has neither signer checkpoint nor note. A note may also come
  // from a direct witness without a supervised signer. Both block transfer.
  // successor is the separate local authorization for this reservation.
  var j: { retained: str, copy: str, successor: bool }
  action initReplacement = all {
    start(false), j' = { retained: "bare", copy: "bare", successor: false },
  }
  action progress(stage: str): bool = all {
    current, s.decision == "used", s.reserved == "A", s.phase == "",
    j.copy == j.retained, j.retained == "bare" or (j.retained == "signer" and stage == "note"),
    j' = { ...j, copy: stage, retained: stage }, s' = { ...s, event: "progress" },
  }
  action restoreUsed = all {
    s.writer != "old", s.decision == "used", s.phase == "",
    s' = { ...s, callers: 0, event: "restore" },
    j' = { ...j, copy: "bare", successor: false },
  }
  action replace(trustBackup: bool): bool = all {
    s.writer == "", s.phase == "",
    if (s.decision == "used" and s.reserved == "A" and j.copy == "bare" and
        (trustBackup or j.retained == j.copy))
      all { promote(true,"A"), j' = { ...j, successor: true } }
    else all { s' = refused, j' = j },
  }
  action resumeAs(writer: str, ignoreRecord: bool): bool = all {
    s.writer != "old", s.phase == "", j' = j,
    if (j.retained == j.copy and (j.successor or ignoreRecord))
      recoverAs(writer,"A","") else s' = refused,
  }
  action replacement(weak: str): bool =
    if (s.phase != "") all { s' = s, j' = j }
    else any {
      all { j' = j, any {
        approve("displaced",true,200,false), inspect, reserve("A",""), restart,
        restore("approved"), restore("missing"), restore("conflict"), fence,
      } },
      progress("signer"), progress("note"), restoreUsed, replace(weak == "backup"),
      resumeAs("old",weak == "record"), resumeAs("new",weak == "record"),
    }
  action stepReplacement = replacement("")
  action stepTrustBackup = replacement("backup")
  action stepIgnoreSuccessor = replacement("record")

  invariant usedAtPromotion = s.event == "promote" implies s.decision == "used"
  invariant cleanTransfer = s.writer == "new" implies j.retained == "bare"
  invariant successorRecorded = s.event == "commit" implies j.successor
  observation lostSignerTransfer = s.event == "promote" and j.copy == "bare" and j.retained == "signer"
  observation lostNoteTransfer = s.event == "promote" and j.copy == "bare" and j.retained == "note"
  observation missingSuccessorCommit = s.event == "commit" and s.writer == "new" and not(j.successor)

  run replacementPending = initReplacement.then(all { approve("displaced",true,200,false), j' = j })
    .then(all { inspect, j' = j }).then(all { reserve("A",""), j' = j })
  run replacementSigner = replacementPending.then(progress("signer"))
    .then(all { fence, j' = j }).then(restoreUsed)
  run replacementNote = replacementPending.then(progress("signer")).then(progress("note"))
    .then(all { fence, j' = j }).then(restoreUsed)
  run replacementMoved = replacementPending.then(all { fence, j' = j })
    .then(resumeAs("old",false)).expect(s.event == "refused")
    .then(replace(false)).then(all { restart, j' = j })
  run replacementRestartTest = replacementMoved.then(resumeAs("old",false))
    .expect(s.event == "refused").then(resumeAs("new",false))
    .expect(s.committedBy == "new" and s.uses == 1 and j.successor)
  run replacementSignerTest = replacementSigner.then(replace(false))
    .expect(s.event == "refused" and s.writer == "" and j.retained == "signer")
  run replacementNoteTest = replacementNote.then(replace(false))
    .expect(s.event == "refused" and s.writer == "" and j.retained == "note")
  run replacementRestoreTest = replacementMoved.then(restoreUsed).then(resumeAs("new",false))
    .expect(s.event == "refused" and s.phase == "" and s.decision == "used")
  run replacementLostSignerTest = replacementSigner.then(replace(true)).expect(lostSignerTransfer)
  run replacementLostNoteTest = replacementNote.then(replace(true)).expect(lostNoteTransfer)
  run replacementMissingRecordTest = replacementMoved.then(restoreUsed)
    .then(resumeAs("new",true)).expect(missingSuccessorCommit)
}
