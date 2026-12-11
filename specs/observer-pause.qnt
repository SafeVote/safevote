// One authenticated election, office, observer, source and register pair.
// The original signed handout still verifies after a pause. The independent
// interlock is outside the database backups and has no reset operation.
module observerPause {
  type State = {
    phase: str, interlock: bool, authority: bool, reviewer: bool, desk: bool,
    cachedOpen: bool, event: str, evidence: str,
    // Ghost history: the implementation cannot consult either fact.
    noticed: bool, recorded: bool,
  }
  var s: State
  action init = s' = { phase: "idle", interlock: false, authority: false,
    reviewer: false, desk: false, cachedOpen: false, event: "", evidence: "",
    noticed: false, recorded: false }
  def clear: State = { ...s, event: "", evidence: "" }
  def idle = s.phase == "idle"
  def pairOpen = not(s.reviewer) and not(s.desk)
  def active = not(s.interlock) and not(s.authority)

  // The reviewer holds the register locks through the first durable stop
  // and all three SQL commits, unless the process exits. A crash before
  // installing the interlock can still lose the verified decision.
  action notice = all {
    idle, pairOpen, active,
    s' = { ...clear, phase: "verified", noticed: true },
  }
  action stop = all {
    s.phase == "verified",
    s' = { ...clear, phase: "stopped", interlock: true, recorded: true },
  }
  action fileStop = all {
    s.phase == "stopped",
    s' = { ...clear, phase: "filed", authority: true },
  }
  // Rechecking the identical signed conflict can finish a stop interrupted
  // before the authority commit. A different valid conflict cannot replace it.
  action retry(exact: bool): bool = all {
    idle, s.interlock,
    s' = if (exact and pairOpen and not(s.authority))
      { ...clear, phase: "filed", authority: true }
      else { ...clear, event: "refused" },
  }
  action mirrorReviewer = all {
    s.phase == "filed", s' = { ...clear, phase: "copied", reviewer: true },
  }
  action mirrorDesk = all {
    s.phase == "copied", s' = { ...clear, phase: "idle", desk: true },
  }
  action reviewerCrash = s' = { ...clear, phase: "idle" }
  action restore(includeAuthority: bool): bool = all {
    idle,
    s' = { ...clear, reviewer: false, desk: false,
      authority: if (includeAuthority) false else s.authority },
  }
  // Weakened control: restore the original valid ACTIVE interlock.
  // A missing, corrupt or foreign file would instead fail the live check.
  action loseInterlock = all {
    idle, s.interlock, s' = { ...clear, interlock: false },
  }

  // A separate publisher may still have a genuine earlier "open" answer.
  // Only a live read of the pinned authority held through use is sufficient.
  action preflight = all {
    idle, pairOpen, active, s' = { ...clear, cachedOpen: true },
  }
  action gate(op: str, proof: str, reuse: bool): bool = all {
    idle,
    s' = if (pairOpen and ((proof == "current" and active) or
            (reuse and proof == "cached" and s.cachedOpen)))
      { ...clear, event: op, evidence: proof, cachedOpen: false }
      else { ...clear, event: "refused" },
  }
  action exercise(reuse: bool, erase: bool): bool = {
    nondet op = Set("handout","advance").oneOf()
    nondet proof = Set("current","missing","wrong-scope","cached").oneOf()
    any {
      notice, stop, fileStop, mirrorReviewer, mirrorDesk, reviewerCrash,
      retry(true), retry(false), restore(false), restore(true),
      preflight, gate(op,proof,reuse), all { erase, loseInterlock },
    }
  }
  action step = exercise(false,false)
  action stepCached = exercise(true,false)
  action stepRollback = exercise(false,true)

  def allowed = s.event == "handout" or s.event == "advance"
  invariant localChecks = allowed implies idle and pairOpen
  invariant liveCheck = allowed implies s.evidence == "current" and active
  invariant stopSurvives = s.recorded implies s.interlock
  invariant noUseAfterStop = s.recorded implies not(allowed)
  observation beforeCommit = s.noticed and not(s.recorded) and s.event == "handout"
  observation lostStop = s.recorded and s.event == "handout"

  run stopped = init.then(notice).then(stop)
  run filed = stopped.then(fileStop)
  run paused = filed.then(mirrorReviewer).then(mirrorDesk)
  run activeTest = init.then(gate("handout","current",false)).expect(allowed)
  run missingTest = init.then(gate("handout","missing",false)).expect(s.event == "refused")
    .then(gate("advance","wrong-scope",false)).expect(s.event == "refused")
  run interlockTest = stopped.then(reviewerCrash)
    .then(gate("handout","current",false)).expect(s.event == "refused")
    .then(gate("advance","current",false)).expect(s.event == "refused")
  run resumedTest = stopped.then(reviewerCrash).then(retry(false)).expect(s.event == "refused")
    .then(retry(true)).then(mirrorReviewer).then(mirrorDesk)
    .expect(s.interlock and s.authority and s.reviewer and s.desk)
  run interruptedTest = filed.then(reviewerCrash).then(gate("handout","current",false))
    .expect(pairOpen and s.event == "refused").then(retry(true)).expect(s.event == "refused")
  run betweenCopiesTest = filed.then(mirrorReviewer).then(reviewerCrash).then(restore(false))
    .then(gate("advance","current",false)).expect(s.event == "refused")
  run restoredTest = paused.then(restore(false)).then(gate("handout","current",false))
    .expect(s.event == "refused").then(restore(false)).then(gate("advance","current",false))
    .expect(s.event == "refused")
  run sqlRollbackTest = paused.then(restore(true)).then(gate("handout","current",false))
    .expect(s.interlock and not(s.authority) and s.event == "refused")
  run earlyCrashTest = init.then(notice).then(reviewerCrash)
    .then(gate("handout","current",false)).expect(beforeCommit)
  run checked = init.then(preflight).then(notice).then(stop).then(fileStop).then(reviewerCrash)
  run recheckTest = checked.then(gate("handout","cached",false)).expect(s.event == "refused")
  run cachedTest = checked.then(gate("handout","cached",true)).expect(lostStop)
  run lostInterlockTest = stopped.then(reviewerCrash).then(loseInterlock)
    .then(gate("handout","current",false)).expect(lostStop and liveCheck)
  run rollbackTest = paused.then(restore(true)).then(loseInterlock)
    .then(gate("handout","current",false)).expect(lostStop and liveCheck)
}
