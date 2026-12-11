// One checkpoint at either close-witness or count-witness. Q denotes the
// authorized exact request including stage, predecessor bytes and roster.
// Writer generation, pins, journal identities and key identities are fixed.
// X is a competing request. The clock may advance from 10 to 20. A and B
// stand for distinct verified replies from the pending key on its message.
module checkpointSigner {
  type State = {
    // Revision 0 empty, 1 bound, 2 intake granted, 3 intake saved,
    // 4 witness granted, 5 witness saved. Each revision is checkpointed.
    revision: int, request: str, signedAt: int, intake: str, witness: str,
    writer: str, stale: bool, work: str, event: str,
    // History only. Never consulted by a transition guard.
    intakeCalls: int, witnessCalls: int, lost: bool, firstIntake: str, firstWitness: str,
  }
  var s: State
  action init = s' = {
    revision: 0, request: "", signedAt: 0, intake: "", witness: "",
    writer: "active", stale: false, work: "", event: "init",
    intakeCalls: 0, witnessCalls: 0, lost: false, firstIntake: "", firstWitness: "",
  }
  val pending = s.revision == 2 or s.revision == 4
  val refused = { ...s, event: "refused" }
  val authorized = s.writer == "active" and not(s.stale)
  pure def verified(row: str): bool = row == "A" or row == "B"
  pure def called(n: int): int = if (n == 0) 1 else 2

  // Fix the first timestamp by symmetry. A restart must reuse it and
  // the original request even if the caller clock has advanced.
  action bind(request: str): bool =
    s' = if (authorized and s.revision == 0 and request == "Q")
      { ...s, revision: 1, request: request, signedAt: 10, event: "bind" }
      else refused
  action restart = all {
    s.revision > 0,
    s' = { ...s, work: "stopped", lost: s.lost or pending, event: "restart" },
  }
  action resume(request: str, now: int, weak: str): bool = all {
    s.work == "stopped",
    val replace = weak == "drift" and s.revision == 3
    val swap = weak == "swap" and s.revision == 3
    s' = if (authorized and (s.request == request or replace) and
             (not(pending) or weak == "retry"))
      { ...s, request: request, signedAt: if (replace) now else s.signedAt,
        intake: if (swap) (if (s.intake == "A") "B" else "A") else s.intake,
        work: if (pending) "granted" else "", event: "resume" }
      else refused,
  }
  // A mismatched checkpoint (including a crash between the checkpoint
  // and local commits) is terminal. No repair or checkpoint rollback.
  action mismatch =
    s' = { ...s, stale: true, work: "stopped", lost: s.lost or pending, event: "mismatch" }
  action fence = s' = { ...s, writer: "fenced", event: "authority" }

  // A CAS on the exact revision admits the next key, never a second
  // concurrent grant. Authorization is read again immediately before use.
  action grant(key: str, cached: bool): bool = {
    val ready = if (key == "intake") s.revision == 1 else s.revision == 3
    s' = if (not(s.stale) and (authorized or cached) and s.work == "" and ready)
      { ...s, revision: if (key == "intake") 2 else 4, work: "granted", event: "grant" }
      else refused
  }
  action invoke(cached: bool): bool = all {
    s.work == "granted",
    s' = if (authorized or cached)
      { ...s, work: "invoked", event: "invoke",
        intakeCalls: if (s.revision == 2) called(s.intakeCalls) else s.intakeCalls,
        witnessCalls: if (s.revision == 4) called(s.witnessCalls) else s.witnessCalls }
      else { ...refused, work: "", lost: true },
  }
  action receive(row: str, unchecked: bool): bool = all {
    s.work == "invoked",
    s' = if (verified(row) or unchecked) { ...s, work: row, event: "receive" }
      else { ...refused, work: "", lost: true },
  }
  // A verified reply arriving after withdrawal can still be retained.
  // Neither the next grant nor release inherits that earlier permission.
  action retain = all {
    verified(s.work) or s.work == "invalid",
    s' = if (s.revision == 2)
      { ...s, intake: s.work, revision: 3, work: "", event: "retain",
        firstIntake: if (s.firstIntake == "") s.work else s.firstIntake }
      else { ...s, witness: s.work, revision: 5, work: "", event: "retain",
        firstWitness: if (s.firstWitness == "") s.work else s.firstWitness },
  }
  action release(weak: str): bool = {
    val complete = s.revision == 5 and s.work == ""
    val early = weak == "unchecked" and s.revision == 4 and verified(s.work)
    s' = if (not(s.stale) and (authorized or weak == "cached") and (complete or early))
      { ...s, event: "release" } else refused
  }

  action attempt(weak: str): bool = any {
    bind("Q"), bind("X"), restart, mismatch, fence,
    resume("Q",20,weak), resume("X",10,weak),
    all { weak == "drift", resume("Q",10,"swap") },
    grant("intake",weak == "cached"), grant("witness",weak == "cached"),
    invoke(weak == "cached"), receive("A",false), receive("B",false),
    receive("invalid",weak == "unchecked"), retain, release(weak),
  }
  action step = attempt("")
  action stepDrift = attempt("drift")
  action stepRetry = attempt("retry")
  action stepCached = attempt("cached")
  action stepUnchecked = attempt("unchecked")

  invariant boundRequest = s.revision == 0 or (s.request == "Q" and s.signedAt == 10)
  invariant exactRetry = s.intake == s.firstIntake and s.witness == s.firstWitness
  invariant currentWriter = Set("bind","resume","grant","invoke","release").contains(s.event)
    implies s.writer == "active"
  invariant matchingCheckpoint = s.stale implies s.work == "stopped" and
    not(Set("bind","resume","grant","invoke","retain","release").contains(s.event))
  invariant grantBeforeUse = Set("grant","invoke","receive").contains(s.event) implies pending
  invariant orderedSignatures = (s.revision >= 3 implies verified(s.intake)) and
    (s.revision == 5 implies verified(s.witness)) and
    (s.witnessCalls > 0 implies s.revision >= 4 and verified(s.intake))
  invariant completeNote = s.event == "release" implies s.revision == 5 and
    verified(s.intake) and verified(s.witness)
  invariant noDoubleIssue = s.intakeCalls <= 1 and s.witnessCalls <= 1
  invariant unresolvedStops = s.lost implies pending and (s.work == "" or s.work == "stopped")

  observation resampled = s.event == "invoke" and s.revision == 4 and s.signedAt == 20
  observation substituted = s.event == "invoke" and s.revision == 4 and s.request == "X"
  observation changedIntake = s.event == "invoke" and s.revision == 4 and not(exactRetry)
  observation repeatedWitness = s.witnessCalls == 2
  observation fencedUse = s.event == "invoke" and s.writer == "fenced"
  observation fencedRelease = s.event == "release" and s.writer == "fenced"
  observation invalidIntake = s.event == "grant" and s.revision == 4 and s.intake == "invalid"
  observation earlyRelease = s.event == "release" and s.witness == ""

  run bound = init.then(bind("Q"))
  run first = bound.then(grant("intake",false)).then(invoke(false))
  run saved = first.then(receive("A",false)).then(retain)
  run second = saved.then(grant("witness",false)).then(invoke(false))
  run complete = second.then(receive("B",false)).then(retain)
  run recoveryTest = saved.then(restart).then(resume("Q",20,""))
    .then(grant("witness",false)).then(invoke(false)).then(receive("B",false))
    .then(retain).then(release(""))
    .expect(s.event == "release" and s.intake == "A" and s.witness == "B" and
      s.signedAt == 10 and s.intakeCalls == 1 and s.witnessCalls == 1)
  run savedNoteTest = complete.then(release("")).then(restart).then(resume("Q",20,""))
    .then(grant("intake",false)).expect(s.event == "refused")
    .then(release("")).expect(s.event == "release" and s.signedAt == 10 and noDoubleIssue)
  run orderTest = init.then(bind("X")).expect(s.revision == 0).then(bind("Q"))
    .then(grant("witness",false)).expect(s.event == "refused")
    .then(grant("intake",false)).then(grant("intake",false)).expect(s.event == "refused")
    .then(invoke(false)).then(receive("A",false)).then(grant("witness",false))
    .expect(s.event == "refused").then(retain).then(restart).then(resume("X",10,""))
    .expect(s.event == "refused" and s.intake == "A")
  run lostGrantTest = bound.then(grant("intake",false)).then(restart).then(resume("Q",20,""))
    .expect(s.event == "refused" and s.lost and s.intakeCalls == 0)
  run lostWitnessTest = second.then(receive("B",false)).then(restart).then(resume("Q",20,""))
    .expect(s.event == "refused" and s.lost and s.witnessCalls == 1 and s.witness == "")
  run invalidTest = first.then(receive("invalid",false)).then(grant("witness",false))
    .expect(s.event == "refused" and s.lost and s.revision == 2)
  run mismatchTest = saved.then(mismatch).then(resume("Q",20,"")).expect(s.event == "refused")
  run grantFenceTest = saved.then(fence).then(grant("witness",false)).expect(s.event == "refused")
  run dispatchFenceTest = bound.then(grant("intake",false)).then(fence).then(invoke(false))
    .expect(s.event == "refused" and s.intakeCalls == 0)
  run lateFenceTest = second.then(fence).then(receive("B",false)).then(retain).then(release(""))
    .expect(s.event == "refused" and s.witness == "B")
  run resampleTest = saved.then(restart).then(resume("Q",20,"drift"))
    .then(grant("witness",false)).then(invoke(false)).expect(resampled)
  run substitutionTest = saved.then(restart).then(resume("X",10,"drift"))
    .then(grant("witness",false)).then(invoke(false)).expect(substituted)
  run swappedTest = saved.then(restart).then(resume("Q",10,"swap"))
    .then(grant("witness",false)).then(invoke(false)).expect(changedIntake)
  run retryTest = second.then(restart).then(resume("Q",20,"retry")).then(invoke(false))
    .expect(repeatedWitness)
  run cachedCallTest = bound.then(grant("intake",false)).then(fence).then(invoke(true)).expect(fencedUse)
  run cachedReplyTest = complete.then(fence).then(release("cached")).expect(fencedRelease)
  run unverifiedTest = first.then(receive("invalid",true)).then(retain)
    .then(grant("witness",false)).expect(invalidIntake)
  run earlyTest = second.then(receive("B",false)).then(release("unchecked")).expect(earlyRelease)
}
