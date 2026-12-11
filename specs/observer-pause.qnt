// Local rehearsal. One authenticated election, office, observer and source,
// one registered pair and one independently pinned approval. Its signatures
// and digest still verify after a pause. The extra authority is outside
// both local backups. It never accepts a request to clear a recorded pause.
module observerPause {
  type State = {
    phase: str, authority: bool, reviewer: bool, desk: bool,
    cachedOpen: bool, event: str, evidence: str,
    // Ghost history: the implementation cannot consult either fact.
    noticed: bool, recorded: bool,
  }
  var s: State
  action init = s' = { phase: "idle", authority: false, reviewer: false, desk: false,
    cachedOpen: false, event: "", evidence: "", noticed: false, recorded: false }
  def clear: State = { ...s, event: "", evidence: "" }
  def idle = s.phase == "idle"
  def pairOpen = not(s.reviewer) and not(s.desk)

  // A reviewer holds both registers from checking a valid conflict until
  // completion or crash. File the stop independently before either mirror.
  action notice = all {
    idle, pairOpen, not(s.authority),
    s' = { ...clear, phase: "verified", noticed: true },
  }
  action fileStop = all {
    s.phase == "verified",
    s' = { ...clear, phase: "filed", authority: true, recorded: true },
  }
  action mirrorReviewer = all {
    s.phase == "filed", s' = { ...clear, phase: "copied", reviewer: true },
  }
  action mirrorDesk = all {
    s.phase == "copied", s' = { ...clear, phase: "idle", desk: true },
  }
  action reviewerCrash = s' = { ...clear, phase: "idle" }
  action restore(bothLost: bool): bool = all {
    idle,
    s' = { ...clear, reviewer: false, desk: false,
      authority: if (bothLost) false else s.authority },
  }

  // A separate publisher may still have a genuine earlier "open" answer.
  // Only a live read of the pinned authority held through use is sufficient.
  action preflight = all {
    idle, pairOpen, not(s.authority), s' = { ...clear, cachedOpen: true },
  }
  action gate(op: str, proof: str, reuse: bool): bool = all {
    idle,
    s' = if (pairOpen and ((proof == "current" and not(s.authority)) or
            (reuse and proof == "cached" and s.cachedOpen)))
      { ...clear, event: op, evidence: proof, cachedOpen: false }
      else { ...clear, event: "refused" },
  }
  action exercise(reuse: bool, erase: bool): bool = {
    nondet op = Set("handout","advance").oneOf()
    nondet proof = Set("current","missing","wrong-scope","cached").oneOf()
    any {
      notice, fileStop, mirrorReviewer, mirrorDesk, reviewerCrash, restore(false),
      preflight, gate(op,proof,reuse), all { erase, restore(true) },
    }
  }
  action step = exercise(false,false)
  action stepCached = exercise(true,false)
  action stepRollback = exercise(false,true)

  def allowed = s.event == "handout" or s.event == "advance"
  invariant localChecks = allowed implies idle and pairOpen
  invariant liveCheck = allowed implies s.evidence == "current" and not(s.authority)
  invariant stopSurvives = s.recorded implies s.authority
  invariant noUseAfterStop = s.recorded implies not(allowed)
  observation beforeCommit = s.noticed and not(s.recorded) and s.event == "handout"
  observation lostStop = s.recorded and s.event == "handout"

  run filed = init.then(notice).then(fileStop)
  run paused = filed.then(mirrorReviewer).then(mirrorDesk)
  run activeTest = init.then(gate("handout","current",false)).expect(allowed)
  run missingTest = init.then(gate("handout","missing",false)).expect(s.event == "refused")
    .then(gate("advance","wrong-scope",false)).expect(s.event == "refused")
  run interruptedTest = filed.then(reviewerCrash).then(gate("handout","current",false))
    .expect(pairOpen and s.event == "refused")
  run betweenCopiesTest = filed.then(mirrorReviewer).then(reviewerCrash).then(restore(false))
    .then(gate("advance","current",false)).expect(s.event == "refused")
  run restoredTest = paused.then(restore(false)).then(gate("handout","current",false))
    .expect(s.event == "refused").then(restore(false)).then(gate("advance","current",false))
    .expect(s.event == "refused")
  run earlyCrashTest = init.then(notice).then(reviewerCrash)
    .then(gate("handout","current",false)).expect(beforeCommit)
  run checked = init.then(preflight).then(notice).then(fileStop).then(reviewerCrash)
  run recheckTest = checked.then(gate("handout","cached",false)).expect(s.event == "refused")
  run cachedTest = checked.then(gate("handout","cached",true)).expect(lostStop)
  run rollbackTest = paused.then(restore(true)).then(gate("handout","current",false))
    .expect(lostStop and liveCheck)
}
