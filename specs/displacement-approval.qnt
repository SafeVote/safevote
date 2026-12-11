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
    callers: int, reserved: str, witnessed: bool, fresh: bool, event: str,
    // The approval names "old" throughout. An empty writer is a durable fence.
    writer: str,
    // Observations only. A resume is never a new use. No further handoff
    // is modeled after the first successful recovery.
    uses: int, recoveredBy: str,
  }
  var s: State
  action start(manual: bool): bool = s' = {
    manual: manual, frozen: false, finding: "", decision: "", expires: 0, now: 198, context: "current",
    callers: 0, reserved: "", witnessed: false, fresh: false, event: "init",
    writer: "old", uses: 0, recoveredBy: "",
  }
  action init = any { start(false), start(true) }
  val refused = { ...s, event: "refused" }
  val current = s.context == "current" and s.writer == "old"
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
    s' = if (s.reserved == "" or (s.witnessed and s.decision == "used") or
             (early and not(s.witnessed)))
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
  action restart = s' = { ...s, callers: 0, event: "restart" }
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
    current, s.reserved != "", not(s.witnessed), not(s.frozen),
    s' = { ...s, writer: "", event: "fence" },
  }
  action promote(sameHead: bool, packet: str): bool = all {
    s.writer == "",
    s' = if (sameHead and packet == s.reserved and packet == "A" and
             s.decision == "used" and not(s.witnessed))
      { ...s, writer: "new", event: "promote" } else refused,
  }
  // 'finish' verifies the witness reply for a reservation still open after
  // expiry. Under the ordinary rules, 'return' reads an existing result from
  // the proposed private case journal. Only the event label changes. After
  // freeze this lookup cannot resubmit the amendment or call intake.
  action recoverAs(writer: str, packet: str, weak: str): bool =
    s' = if ((writer == s.writer or (weak == "unfenced" and writer == "old")) and
             s.reserved != "" and (not(s.frozen) or s.witnessed) and (s.decision == "used" or weak == "journal") and
             (packet == s.reserved or weak == "substitute"))
      { ...s, reserved: packet, witnessed: true, recoveredBy: writer,
        event: if (s.witnessed) "return" else "finish" }
      else refused
  action recover(packet: str, weak: str): bool = recoverAs("old",packet,weak)

  // Separate ordinary intake. The disputed revision 1 was consumed and
  // cannot be used again. The witnessed amendment voids it but never resets
  // the revision. This action stops at a new reservation, before counting.
  action ballot(packet: str, weak: str): bool = all {
    s.finding == "displaced",
    s' = if (s.writer != "" and s.witnessed and not(s.fresh) and packet == "new2" and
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
    fence, promote(false,"A"), promote(true,""), promote(true,"otherKey"), promote(true,"A"),
    { nondet w = Set("old","new").oneOf()
      nondet p = Set("A","otherBytes","otherKey").oneOf()
      recoverAs(w,p,weak) },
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

  invariant displacementRequired = s.decision == "" or s.finding == "displaced"
  invariant reviewedContext = s.event == "reserve" implies current
  invariant oneUse = s.uses <= 1
  invariant exactAmendment = s.reserved == "" or s.reserved == "A"
  invariant decisionRequired = Set("finish","return").contains(s.event) implies s.decision == "used"
  invariant currentRecoveryWriter = s.witnessed implies s.writer != "" and s.recoveredBy == s.writer
  invariant onTime = s.event == "reserve" implies timely
  invariant separateBallot = s.event == "ballot" implies s.witnessed and inWindow
  invariant freezeStopsIntake = s.frozen implies not(Set("reserve","ballot").contains(s.event))
  invariant freezeWaits = s.event == "freeze" implies s.reserved == "" or s.witnessed
  observation absenceApproved = s.finding == "absent"
  observation forkApproved = s.finding == "fork"
  observation doubleUse = s.uses == 2
  observation staleReview = s.event == "reserve" and s.context == "head"
  observation changedPacket = s.event == "finish" and s.reserved == "otherBytes"
  observation lostDecision = s.event == "finish" and s.decision == "approved"
  observation expiredReview = not(s.manual) and s.event == "reserve" and s.expires == 199 and s.now == 199
  observation inheritedTime = not(s.manual) and s.event == "ballot" and s.now >= 200
  observation manualExpiryIgnored = s.manual and s.event == "reserve" and s.now == s.expires
  observation frozenApproval = s.manual and s.frozen and s.event == "reserve" and timely
  observation frozenBallot = s.manual and s.frozen and s.event == "ballot" and timely
  observation frozePending = s.manual and s.event == "freeze" and s.reserved != "" and not(s.witnessed)
  observation retiredFinish = s.event == "finish" and s.writer == "new" and s.recoveredBy == "old"
  observation retiredReturn = s.event == "return" and s.writer == "new" and s.recoveredBy == "old"

  run approved = start(false).then(approve("displaced",true,200,false))
  run checked = approved.then(inspect)
  run pending = checked.then(reserve("A",""))
  run raced = checked.then(inspect).then(reserve("A",""))
  run late = checked.then(advance(199)).then(reserve("A","")).then(advance(201))
    .then(recover("A",""))
  run findingsTest = start(false).then(approve("fork",true,200,false))
    .then(approve("absent",true,200,false)).then(approve("changed",true,200,false))
    .then(approve("seen",true,200,false)).then(approve("displaced",false,200,false))
    .expect(s.decision == "")
  run raceTest = raced.then(reserve("A","")).expect(s.uses == 1 and s.event == "refused")
    .then(restart).then(recover("otherBytes","")).expect(not(s.witnessed))
    .then(recover("A","")).then(restart).then(recover("A",""))
    .expect(s.event == "return" and s.uses == 1)
  run bytesTest = checked.then(reserve("otherBytes","")).then(inspect).then(reserve("otherKey",""))
    .expect(s.reserved == "" and s.uses == 0)
  run headTest = checked.then(change("head")).then(reserve("A","")).expect(s.event == "refused")
  run writerTest = checked.then(change("writer")).then(reserve("A","")).expect(s.event == "refused")
  run handoffTest = raced.then(fence).then(restart).then(advance(201))
    .then(promote(true,"A")).then(restart).then(recoverAs("new","A",""))
    .expect(s.event == "finish" and s.uses == 1 and s.recoveredBy == "new")
    .then(freeze(false)).then(restart).then(recoverAs("new","A",""))
    .expect(s.frozen and s.event == "return" and s.uses == 1)
  run wrongWriterTest = raced.then(recoverAs("new","A","")).expect(not(s.witnessed))
    .then(fence).then(recover("A","")).then(recoverAs("new","A","")).expect(not(s.witnessed))
    .then(promote(true,"A")).then(reserve("A","")).expect(s.event == "refused" and s.uses == 1)
    .then(recover("A","")).then(recoverAs("new","otherBytes","")).expect(not(s.witnessed))
    .then(recoverAs("new","A","")).then(recover("A",""))
    .expect(s.witnessed and s.event == "refused" and s.recoveredBy == "new")
  run handoffMismatchTest = pending.then(fence).then(promote(false,"A")).then(promote(true,""))
    .then(promote(true,"otherKey")).expect(s.writer == "" and s.reserved == "A")
    .then(restore("approved")).then(promote(true,"A")).then(restart)
    .expect(s.writer == "" and s.uses == 1 and not(s.witnessed))
  run promoted = pending.then(fence).then(promote(true,"A"))
  run unfencedTest = promoted.then(recover("A","unfenced")).expect(retiredFinish)
  run unfencedReturnTest = promoted.then(recoverAs("new","A","")).then(restart)
    .then(recover("A","unfenced")).expect(retiredReturn)
  run keyTest = checked.then(change("credential")).then(reserve("A","")).expect(s.event == "refused")
  run pendingTest = checked.then(change("pending")).then(reserve("A","")).expect(s.event == "refused")
  run freezeTest = checked.then(advance(200)).then(freeze(false)).expect(s.frozen)
    .then(reserve("A","")).expect(s.event == "refused")
  run gapTest = start(false).then(change("gap")).then(approve("displaced",true,200,false)).expect(s.decision == "")
  run rollbackTest = pending.then(restore("approved")).then(recover("A","")).expect(s.event == "refused")
    .then(inspect).then(reserve("A","")).expect(s.event == "refused" and s.uses == 1)
  run missingTest = pending.then(restart).then(restore("missing")).then(recover("A",""))
    .expect(not(s.witnessed))
  run conflictTest = pending.then(recover("A","")).then(restore("conflict")).then(recover("A",""))
    .expect(s.event == "refused")
  run expiryTest = start(false).then(approve("displaced",true,199,false)).then(inspect)
    .then(advance(199)).then(reserve("A","")).expect(s.event == "refused")
  run deadlineTest = checked.then(advance(200)).then(reserve("A","")).expect(s.event == "refused")
  run drainTest = late.expect(s.witnessed and not(s.fresh)).then(ballot("new2",""))
    .expect(s.event == "refused" and not(s.fresh))
  run revisionTest = approved.then(ballot("old1","")).expect(s.event == "refused")
    .then(inspect).then(reserve("A","")).then(recover("A",""))
    .then(ballot("old1","")).then(ballot("new1","")).expect(not(s.fresh))
    .then(ballot("new2","")).expect(s.fresh)

  run manualApproved = start(true).then(approve("displaced",true,200,false))
  run manualChecked = manualApproved.then(inspect)
  run manualPending = manualChecked.then(reserve("A",""))
  run manualHandoffTest = manualPending.then(fence).then(promote(true,"A"))
    .then(freeze(false)).expect(not(s.frozen)).then(advance(201))
    .then(recoverAs("new","A","")).then(ballot("new2",""))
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
    .then(advance(201)).then(restart).then(recover("A","")).expect(s.witnessed)
    .then(freeze(false)).then(restart).then(recover("A",""))
    .expect(s.frozen and s.event == "return" and s.uses == 1)
  run manualFreshTest = start(true).then(advance(200)).then(approve("displaced",true,201,false))
    .then(inspect).then(reserve("A","")).then(advance(201)).then(recover("A",""))
    .then(ballot("new2","")).expect(s.fresh and not(timely) and not(s.frozen))
  run manualFrozenBallotTest = manualPending.then(recover("A","")).then(freeze(false))
    .then(ballot("new2","")).expect(s.frozen and timely and not(s.fresh) and s.event == "refused")
}
