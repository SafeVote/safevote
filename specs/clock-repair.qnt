// One stopped writer and the signed interval [100,200). The independent
// reviewer pins the original primary (150), a higher retained reading,
// the opening, exact tip and complete reservation journal. No service,
// signing, freeze, writer handoff or automatic repair action is available.
// The custodian and retention survive. Whole-authority rollback, operator
// authentication, clock accuracy and liveness are outside this bound.
module clockRepair {
  // O is the opening. A is one verified append. A2 denotes a different
  // valid witness note at the same root. Equality stands for exact bytes.
  type Evidence = {
    scope: str, tip: str, prefix: str, approved: str, slot: str,
    journal: str, pending: str, signer: str,
  }
  pure val opening = { scope: "active", tip: "O", prefix: "O", approved: "O",
    slot: "", journal: "", pending: "", signer: "" }
  pure val acknowledged = { ...opening, tip: "A", prefix: "A", approved: "A",
    slot: "A", journal: "A" }
  pure val lostSlot = { ...opening, pending: "A" }
  pure val unresolved = { ...lostSlot, slot: "pending", signer: "granted" }
  pure val rival = { ...acknowledged, journal: "A2" }
  pure def maximum(a: int, b: int): int = if (a > b) a else b
  type State = {
    evidence: Evidence, primary: int, kept: int, approvedHigh: int,
    phase: str, event: str,
    // Ghost maximum of the durable observations. Never read by a guard.
    peak: int,
  }
  var s: State
  action init = s' = { evidence: opening, primary: 0, kept: 0, approvedHigh: 0,
    phase: "start", event: "init", peak: 0 }
  action stopped(v: Evidence, p: int, k: int, approved: int): bool = all {
    s.phase == "start",
    s' = { evidence: v, primary: p, kept: k, approvedHigh: approved,
      phase: "stopped", event: "inspect", peak: maximum(p,k) },
  }
  action gap(v: Evidence): bool = stopped(v,150,200,200)
  val idle = s.phase == "stopped"
  val matched = s.primary == s.kept
  val exact = s.evidence == opening or s.evidence == acknowledged
  val currentPair = s.primary == 150 and s.kept == s.approvedHigh
  val refused = { ...s, phase: "stopped", event: "refused" }

  // Under the primary lock, compare the verified chain and the live
  // journal with the approved evidence before even a read-only retry.
  action inspect(weak: str): bool = all {
    idle,
    {
      val v = s.evidence
      val history = v.scope == "active" and v.tip == v.prefix and v.tip == v.approved
        and ((v.tip == "O" and v.slot == "") or (v.tip == "A" and v.slot == "A"))
      val custody = v.pending == "" and v.signer == "" and v.journal == v.slot
      s' = if (not(history) or (not(custody) and weak != "history")) refused
        else if (matched and s.kept >= s.approvedHigh) { ...s, event: "replay" }
        else if (currentPair or (weak == "stale" and s.primary == 150 and s.kept > s.approvedHigh))
          { ...s, phase: "checked", event: "checked" }
        else refused
    },
  }
  // A new independent comparison supplies the updated tuple. A retry by
  // itself cannot change the approved high after a partial repair.
  action review = all {
    idle, s.primary == 150, s.kept > s.approvedHigh,
    s' = { ...s, approvedHigh: s.kept, event: "review" },
  }
  // Read the trusted clock only for an approved gap. Retain the actual
  // observation before committing the primary, including a later cutoff.
  action retain(now: int, rewind: bool): bool = all {
    s.phase == "checked",
    s' = if (now < s.kept and not(rewind)) refused
      else { ...s, kept: now, peak: maximum(s.peak,now), phase: "retained", event: "retain" },
  }
  action commit = all {
    s.phase == "retained",
    s' = { ...s, primary: s.kept, phase: "committed", event: "commit" },
  }
  action reply = all {
    s.phase == "committed", s' = { ...s, phase: "stopped", event: "reply" },
  }
  // Each transaction is atomic. A failure before COMMIT has no durable
  // effect on that copy. A lost reply cannot undo a successful COMMIT.
  action cut = all {
    Set("checked","retained","committed").contains(s.phase),
    s' = { ...s, phase: "stopped", event: "cut" },
  }
  action examples = any {
    gap(opening), gap(acknowledged), gap(lostSlot), gap(unresolved), gap(rival),
    gap({ ...opening, signer: "orphan" }), gap({ ...lostSlot, slot: "pending" }),
    gap({ ...unresolved, signer: "winner" }),
    gap({ ...acknowledged, prefix: "A2" }), gap({ ...acknowledged, slot: "B" }),
    gap({ ...acknowledged, approved: "A2" }), gap({ ...acknowledged, journal: "" }),
    { nondet why = Set("manual","fenced","retired","unknown","other-writer",
        "wrong-id","wrong-opening","intent","frozen","closing").oneOf()
      gap({ ...opening, scope: why }) },
    stopped(opening,150,175,175), stopped(opening,200,150,200),
    stopped(opening,150,150,200), stopped(opening,175,200,200),
    stopped(lostSlot,200,200,200),
  }
  action attempt(weak: str): bool = any {
    examples, inspect(weak), review,
    { nondet sample = Set(175,199,200,205).oneOf()
      retain(sample,weak == "rewind") },
    commit, reply, cut,
  }
  action step = attempt("")
  action stepHistory = attempt("history")
  action stepStale = attempt("stale")
  action stepRewind = attempt("rewind")

  invariant exactEvidence = Set("checked","retain","commit","reply","replay").contains(s.event)
    implies exact
  invariant approvedPair = s.event == "checked" implies currentPair
  invariant durableFloor = maximum(s.primary,s.kept) == s.peak
  invariant retainedFirst = s.phase == "retained" implies s.primary < s.kept
  invariant checkedReturn = Set("reply","replay").contains(s.event)
    implies matched and s.kept >= s.approvedHigh
  invariant cutoffPreserved = matched and s.peak >= 200 implies s.primary >= 200
  observation missingSlot = s.event == "reply" and s.evidence == lostSlot
  observation otherSignature = s.event == "reply" and s.evidence == rival
  observation reusedReview = s.event == "checked" and s.kept > s.approvedHigh
  observation erasedCutoff = matched and s.peak >= 200 and s.kept < 200

  run checked = init.then(gap(opening)).then(inspect(""))
  run retained = checked.then(retain(205,false))
  run interrupted = retained.then(cut)
  run beforeTest = checked.then(cut).expect(s.primary == 150 and s.kept == 200)
    .then(inspect("")).then(retain(200,false)).then(commit).then(reply).expect(matched)
  run newerTest = interrupted.then(inspect("")).expect(s.event == "refused" and s.kept == 205)
    .then(review).then(inspect("")).then(retain(205,false)).then(commit).then(reply)
    .expect(matched and s.primary == 205)
  run sameTest = checked.then(retain(200,false)).then(cut)
    .then(inspect("")).then(retain(200,false)).then(commit).then(reply).expect(matched)
  run lostReplyTest = retained.then(commit).then(cut).then(inspect(""))
    .expect(s.event == "replay" and s.primary == 205)
  run signedTest = init.then(gap(acknowledged)).then(inspect("")).then(retain(200,false))
    .then(commit).then(reply).expect(matched and exact)
  run earlierTest = init.then(stopped(opening,150,175,175)).then(inspect(""))
    .then(retain(199,false)).then(commit).then(reply).expect(s.primary == 199)
  run rollbackTest = checked.then(retain(199,false)).expect(s.event == "refused" and s.kept == 200)
  run reverseTest = init.then(stopped(opening,200,150,200)).then(inspect("")).expect(s.event == "refused")
  run belowTest = init.then(stopped(opening,150,150,200)).then(inspect("")).expect(s.event == "refused")
  run equalPendingTest = init.then(stopped(lostSlot,200,200,200)).then(inspect("")).expect(s.event == "refused")
  run pendingTest = init.then(gap(lostSlot)).then(inspect("")).expect(s.event == "refused")
  run unresolvedTest = init.then(gap(unresolved)).then(inspect("")).expect(s.event == "refused")
  run signatureTest = init.then(gap(rival)).then(inspect("")).expect(s.event == "refused")
  run frozenTest = init.then(gap({ ...opening, scope: "frozen" })).then(inspect("")).expect(s.event == "refused")
  run missingTest = init.then(gap({ ...opening, scope: "unknown" })).then(inspect("")).expect(s.event == "refused")
  run weakHistoryTest = init.then(gap(lostSlot)).then(inspect("history"))
    .then(retain(200,false)).then(commit).then(reply).expect(missingSlot)
  run weakSignatureTest = init.then(gap(rival)).then(inspect("history"))
    .then(retain(200,false)).then(commit).then(reply).expect(otherSignature)
  run weakStaleTest = interrupted.then(inspect("stale")).expect(reusedReview)
  run weakRewindTest = checked.then(retain(199,true)).then(commit).expect(erasedCutoff)
}
