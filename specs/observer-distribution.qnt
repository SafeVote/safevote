// Registered handout only, after provisioning a distinct distributor and
// reviewer for one election. R and A are exact authenticated approval digests.
// The observation fields remember commitments even if both files roll back.
module observerDistribution {
  type State = {
    desk: str, reviewer: str, deskPaused: bool, reviewerPaused: bool,
    writing: bool,
    // Facts for invariants and the set of possible backups, never credentials.
    advanced: bool, savedA: bool, pauseSeen: bool,
    event: str, evidence: str, delivered: str,
  }
  var s: State
  action init = s' = { desk: "R", reviewer: "R", deskPaused: false,
    reviewerPaused: false, writing: false, advanced: false, savedA: false,
    pauseSeen: false, event: "start", evidence: "", delivered: "" }

  def result(event: str): State = { ...s, event: event, evidence: "", delivered: "" }
  // Since there is exactly one possible successor, a head names the whole
  // history. "matched" also requires both files, roles and original pairing.
  def active = not(s.deskPaused) and not(s.reviewerPaused) and s.desk == s.reviewer

  // A verified successor of R or a verified conflict rooted at R. Both
  // locks cover the check. The reviewer commits first, leaving the desk
  // locked until it commits or the process stops.
  action update(pause: bool, proof: str): bool = all {
    not(s.writing),
    s' = if (proof == "matched" and active and (pause or s.desk == "R"))
      { ...result(if (pause) "pause" else "advance"), writing: true, evidence: proof,
        reviewer: if (pause) s.reviewer else "A", reviewerPaused: pause,
        advanced: s.advanced or not(pause), pauseSeen: s.pauseSeen or pause }
      else result("refused"),
  }
  action finish = all {
    s.writing,
    s' = { ...result("finish"), desk: s.reviewer, deskPaused: s.reviewerPaused,
      savedA: s.savedA or s.reviewer == "A", writing: false },
  }
  action restart = s' = { ...result("restart"), writing: false }

  // Restore an actual unpaused backup. In the weak rollback model the
  // protected register can also revert, erasing the last durable evidence.
  action restore(version: str, both: bool): bool = all {
    not(s.writing), version == "R" or (version == "A" and s.savedA),
    s' = { ...result("restore"), desk: version, deskPaused: false,
      reviewer: if (both) version else s.reviewer,
      reviewerPaused: if (both) false else s.reviewerPaused },
  }

  // A read and publication are one action under both locks. Evidence is
  // the result of opening the two supplied registers for this attempt.
  action publish(copy: str, proof: str, localOnly: bool): bool = all {
    not(s.writing),
    s' = if (copy == s.desk and not(s.deskPaused) and
      (localOnly or (proof == "matched" and active)))
      { ...result("send"), evidence: proof, delivered: copy }
      else result("refused"),
  }
  action exercise(localOnly: bool, rollback: bool): bool = {
    nondet x = Set("R","A").oneOf()
    nondet p = Set("matched","missing","wrong-role","other-pair","damaged").oneOf()
    any {
      update(true,p), update(false,p), finish, restart, restore(x,false),
      all { rollback, restore(x,true) },
      publish(x,p,localOnly),
    }
  }
  action step = exercise(false,false)
  action stepLocal = exercise(true,false)
  action stepRollback = exercise(false,true)

  invariant checkedWrite = s.writing implies s.evidence == "matched"
  invariant exactCopy = s.event == "send" implies s.delivered == s.desk and not(s.deskPaused)
  invariant bothRequired = s.event == "send" implies s.evidence == "matched" and active
  invariant noStaleHandout = s.advanced and s.event == "send" implies s.delivered == "A"
  invariant pauseHolds = s.pauseSeen implies s.event != "send" and s.event != "advance"
  observation lostPause = s.pauseSeen and s.event == "send" and s.delivered == "A"
  observation missingEvidence = s.event == "send" and s.evidence == "missing"
  observation staleHandout = s.advanced and s.delivered == "R"

  run advanced = init.then(update(false,"matched")).then(finish)
  run stopped = advanced.then(update(true,"matched")).then(finish).then(restart)
  run handoutTest = advanced.then(publish("R","matched",false)).expect(s.event == "refused")
    .then(publish("A","matched",false)).expect(s.delivered == "A")
  run incompleteTest = init.then(update(false,"matched")).then(restart)
    .then(publish("R","matched",false)).expect(s.event == "refused")
    .then(publish("A","matched",false)).expect(s.event == "refused")
    .then(update(false,"matched")).expect(s.event == "refused")
  run interruptedPauseTest = advanced.then(update(true,"matched")).then(restart)
    .then(publish("A","matched",false)).expect(s.event == "refused" and not(s.deskPaused))
  run restoredPauseTest = stopped.then(restore("A",false))
    .then(publish("A","matched",false)).expect(s.event == "refused" and s.reviewerPaused)
    .then(restore("R",false)).then(update(false,"matched")).expect(s.event == "refused")
  run olderTest = advanced.then(restore("R",false))
    .then(publish("R","matched",false)).expect(s.event == "refused")
    .then(restore("A",false)).then(publish("A","matched",false)).expect(s.delivered == "A")
  run evidenceTest = advanced.then(publish("A","missing",false)).expect(s.event == "refused")
    .then(publish("A","wrong-role",false)).expect(s.event == "refused")
    .then(publish("A","other-pair",false)).expect(s.event == "refused")
    .then(publish("A","damaged",false)).expect(s.event == "refused")
    .then(update(true,"missing")).expect(s.event == "refused" and not(s.pauseSeen))
  run localOnlyTest = stopped.then(restore("A",false)).then(publish("A","matched",true))
    .expect(lostPause and s.reviewerPaused)
  run missingTest = advanced.then(publish("A","missing",true)).expect(missingEvidence)
  run rollbackTest = stopped.then(restore("A",true)).then(publish("A","matched",false))
    .expect(lostPause and bothRequired)
  run rollbackGapTest = advanced.then(update(true,"matched")).then(restart)
    .then(restore("A",true)).then(publish("A","matched",false)).expect(lostPause)
  run staleTest = advanced.then(restore("R",true)).then(publish("R","matched",false))
    .expect(staleHandout)
}
