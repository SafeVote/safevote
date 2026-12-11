// Proposal in docs/spec/interrupted-recovery.md, not an intake policy.
// One case, one handle and two callers racing for the same approval.
// A binds the exact signed void-earlier amendment AND the new credential.
// All other case fields are fixed. Evidence, signatures, consent, a ruling
// and current copies are externally checked facts, never inferred here.
// The scheduled poll is open at 198, closes at 200 and never reopens.
module displacementApproval {
  type State = {
    finding: str, decision: str, expires: int, now: int, context: str,
    callers: int, reserved: str, witnessed: bool, fresh: bool, event: str,
    // Ghost count of new reservations. A resume is never a new use.
    uses: int,
  }
  var s: State
  action init = s' = {
    finding: "", decision: "", expires: 0, now: 198, context: "current",
    callers: 0, reserved: "", witnessed: false, fresh: false, event: "init", uses: 0,
  }
  val refused = { ...s, event: "refused" }
  val current = s.context == "current"
  val timely = s.now < 200 and s.now < s.expires

  // "displaced" means compatible verified histories, both exact prefixes
  // of the writer, with displacement in at least one. "fork" includes a
  // split AFTER a shared ballot. All non-local review requirements, including
  // two decisions on the identical case, must also hold.
  action approve(finding: str, reviewed: bool, expiry: int, loose: bool): bool =
    s' = if (s.decision == "" and current and reviewed and s.now < expiry and expiry <= 200 and
             (finding == "displaced" or (loose and Set("fork","absent").contains(finding))))
      { ...s, finding: finding, decision: "approved", expires: expiry, event: "approve" }
      else refused
  action advance(value: int): bool = all {
    s.now < value, s' = { ...s, now: value, event: "time" },
  }
  // Each label is one way the approved context can cease to match before
  // reservation. A pending case transfer or a new review is out of scope.
  action change(reason: str): bool = all {
    current, s.reserved == "", s' = { ...s, context: reason, event: "change" },
  }
  // The two callers have indistinguishable permissions. Both can pass
  // the same initial check before either acquires the recording lock.
  action inspect =
    s' = if (s.decision == "approved" and current and timely and s.callers < 2)
      { ...s, callers: s.callers + 1, event: "inspect" } else refused
  action reserve(packet: str, weak: str): bool = all {
    s.callers > 0,
    val locked = s.decision == "approved" and current and s.reserved == ""
    val exact = packet == "A" or weak == "substitute"
    val caller = { ...s, callers: s.callers - 1 }
    s' = if (exact and (locked or weak == "cached") and (timely or weak == "time"))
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
  // 'finish' includes successful checking of the witness reply. The same
  // reservation can drain after expiry. A saved result needs no new grant.
  action recover(packet: str, weak: str): bool =
    s' = if (s.reserved != "" and (s.decision == "used" or weak == "journal") and
             (packet == s.reserved or weak == "substitute"))
      { ...s, reserved: packet, witnessed: true,
        event: if (s.witnessed) "return" else "finish" }
      else refused

  // Separate ordinary intake. The disputed revision 1 was consumed and
  // cannot be used again. The witnessed amendment voids it but never resets
  // the revision. This action stops at a new reservation, before counting.
  action ballot(packet: str, inherited: bool): bool = all {
    s.finding == "displaced",
    s' = if (s.witnessed and not(s.fresh) and packet == "new2" and
             (s.now < 200 or inherited))
      { ...s, fresh: true, event: "ballot" } else refused,
  }

  action attempt(weak: str): bool = any {
    { nondet f = Set("displaced","absent","fork","seen","changed").oneOf()
      approve(f,true,200,weak == "absence") },
    approve("displaced",false,200,false), approve("displaced",true,199,false),
    { nondet c = Set("head","credential","writer","pending","freeze","gap").oneOf()
      change(c) },
    advance(199), advance(200), advance(201), inspect, restart,
    reserve("A",weak), reserve("otherBytes",weak), reserve("otherKey",weak),
    restore("approved"), restore("missing"), restore("conflict"),
    recover("A",weak), recover("otherBytes",weak), recover("otherKey",weak),
    ballot("old1",false), ballot("new1",false), ballot("new2",weak == "time"),
  }
  action step = attempt("")
  action stepAbsence = attempt("absence")
  action stepCached = attempt("cached")
  action stepSubstitute = attempt("substitute")
  action stepJournal = attempt("journal")
  action stepTime = attempt("time")

  invariant displacementRequired = s.decision == "" or s.finding == "displaced"
  invariant reviewedContext = s.event == "reserve" implies current
  invariant oneUse = s.uses <= 1
  invariant exactAmendment = s.reserved == "" or s.reserved == "A"
  invariant decisionRequired = Set("finish","return").contains(s.event) implies s.decision == "used"
  invariant onTime = s.event == "reserve" implies timely
  invariant separateBallot = s.event == "ballot" implies s.witnessed and s.now < 200
  observation absenceApproved = s.finding == "absent"
  observation forkApproved = s.finding == "fork"
  observation doubleUse = s.uses == 2
  observation staleReview = s.event == "reserve" and s.context == "head"
  observation changedPacket = s.event == "finish" and s.reserved == "otherBytes"
  observation lostDecision = s.event == "finish" and s.decision == "approved"
  observation expiredReview = s.event == "reserve" and s.expires == 199 and s.now == 199
  observation inheritedTime = s.event == "ballot" and s.now >= 200

  run approved = init.then(approve("displaced",true,200,false))
  run checked = approved.then(inspect)
  run pending = checked.then(reserve("A",""))
  run raced = checked.then(inspect).then(reserve("A",""))
  run late = checked.then(advance(199)).then(reserve("A","")).then(advance(201))
    .then(recover("A",""))
  run findingsTest = init.then(approve("fork",true,200,false))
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
  run keyTest = checked.then(change("credential")).then(reserve("A","")).expect(s.event == "refused")
  run pendingTest = checked.then(change("pending")).then(reserve("A","")).expect(s.event == "refused")
  run freezeTest = checked.then(change("freeze")).then(reserve("A","")).expect(s.event == "refused")
  run gapTest = init.then(change("gap")).then(approve("displaced",true,200,false)).expect(s.decision == "")
  run rollbackTest = pending.then(restore("approved")).then(recover("A","")).expect(s.event == "refused")
    .then(inspect).then(reserve("A","")).expect(s.event == "refused" and s.uses == 1)
  run missingTest = pending.then(restart).then(restore("missing")).then(recover("A",""))
    .expect(not(s.witnessed))
  run conflictTest = pending.then(recover("A","")).then(restore("conflict")).then(recover("A",""))
    .expect(s.event == "refused")
  run expiryTest = init.then(approve("displaced",true,199,false)).then(inspect)
    .then(advance(199)).then(reserve("A","")).expect(s.event == "refused")
  run deadlineTest = checked.then(advance(200)).then(reserve("A","")).expect(s.event == "refused")
  run drainTest = late.expect(s.witnessed and not(s.fresh)).then(ballot("new2",false))
    .expect(s.event == "refused" and not(s.fresh))
  run revisionTest = approved.then(ballot("old1",false)).expect(s.event == "refused")
    .then(inspect).then(reserve("A","")).then(recover("A",""))
    .then(ballot("old1",false)).then(ballot("new1",false)).expect(not(s.fresh))
    .then(ballot("new2",false)).expect(s.fresh)
}
