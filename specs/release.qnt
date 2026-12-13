// -*- mode: Bluespec; -*-

/// One election, one ordinary release and at most one emergency repair.
/// Each string denotes exact bytes. Baseline binds the release, dependency
/// inventory, election definition and configuration. The author, two review
/// authorities and operator are distinct authenticated principals. The
/// separate retained copy survives. This models policy, not authentication,
/// cryptography, joint rollback, deployment code or eventual progress.
module release {
  type Change = { diff: str, baseline: str, artifact: str }
  type Decision = { change: Change, reviewer: str }
  type State = {
    phase: str, proposal: Change, approval: Decision,
    active: Change, decision: Decision, operator: str, locked: Change,
    local: Set[str], retained: Set[str],
    // Observations only: the evidence at suspension and the reviewed repair.
    suspendedAt: Set[str], checked: Change,
    // Two authenticated decisions on this reconciliation; restore invalidates both.
    resumeSigners: Set[str],
  }
  var s: State
  pure val empty = { diff: "", baseline: "", artifact: "" }
  pure val none = { change: empty, reviewer: "" }
  pure val normal = { diff: "A", baseline: "rules", artifact: "build1" }
  pure val edited = { ...normal, diff: "B" }
  pure val config = { ...normal, baseline: "other rules" }
  pure val substitute = { ...normal, artifact: "build2" }
  pure val fix = { diff: "repair", baseline: "updated", artifact: "build3" }
  pure val rollback = { diff: "compatible rollback", baseline: "rules", artifact: "previous" }
  pure val candidates = Set(normal, edited, config, substitute, fix, rollback)
  pure val resumeRoles = Set("authority", "emergency")
  pure val fresh = Set("new ballot", "new checkpoint")
  // Each item names the entire ordered history of that class, including its
  // contents. A fork of the same size has a different checkpoint.
  pure val opening = Set("freeze")
  pure val accepted = Set("freeze", "ballots", "checkpoint", "revocations")
  pure val fork = accepted.exclude(Set("checkpoint")).union(Set("fork"))
  pure val copies = Set(opening, accepted, fork,
    accepted.exclude(Set("revocations")), accepted.exclude(Set("freeze")),
    accepted.exclude(Set("ballots")))

  action init = s' = {
    phase: "draft", proposal: normal, approval: none,
    active: empty, decision: none, operator: "", locked: empty,
    local: Set(), retained: Set(), suspendedAt: Set(), checked: empty, resumeSigners: Set(),
  }
  val mutable = Set("draft", "suspended").contains(s.phase)
  val authority = if (s.phase == "draft") "reviewer" else "emergency"
  action propose(c: Change): bool =
    s' = if (mutable and c != s.proposal) { ...s, proposal: c, approval: none } else s
  action approve(who: str, c: Change): bool =
    s' = if (mutable and who == authority and c == s.proposal)
      { ...s, approval: { change: c, reviewer: who } } else s

  /// Compare the actual installation to the independently approved bytes.
  /// Rejected attempts leave both the running release and the evidence alone.
  action deploy(who: str, c: Change): bool =
    s' = if (mutable and who == "operator" and c == s.proposal and
             s.approval == { change: c, reviewer: authority })
      { ...s, active: c, decision: s.approval, operator: who, approval: none,
        phase: if (s.phase == "draft") "installed" else "repaired" }
      else s
  action freeze =
    s' = if (s.phase == "installed")
      { ...s, phase: "voting", locked: s.active, local: opening, retained: opening }
      else s
  action record =
    s' = if (s.phase == "voting") { ...s, local: accepted, retained: accepted }
      else if (s.phase == "resumed")
        { ...s, phase: "cast", local: s.local.union(fresh), retained: s.retained.union(fresh) }
      else s
  /// A witnessed election close is terminal, including a close observed
  /// while reconciling a repair. Closing never grants a release approval.
  action closePoll =
    s' = if (s.phase == "suspended")
      { ...s, phase: "closedBeforeRepair", approval: none }
      else if (Set("voting", "repaired", "reconciled", "resumed", "cast").contains(s.phase))
        { ...s, phase: "closed" } else s
  action suspend =
    s' = if (s.phase == "voting")
      { ...s, phase: "suspended", proposal: fix, approval: none, suspendedAt: s.local }
      else s

  /// A restore can be stale even after a successful reconciliation. Any
  /// restore makes that comparison obsolete, even if the same bytes return.
  action restore(copy: Set[str]): bool =
    s' = if (Set("repaired", "reconciled").contains(s.phase))
      { ...s, phase: "repaired", local: copy, checked: empty, resumeSigners: Set() } else s
  action reconcile =
    s' = if (s.phase == "repaired" and s.local == s.retained)
      { ...s, phase: "reconciled", checked: s.active } else s
  action signResume(who: str, change: Change, evidence: Set[str]): bool =
    s' = if (s.phase == "reconciled" and resumeRoles.contains(who) and
             change == s.checked and evidence == s.retained)
      { ...s, resumeSigners: s.resumeSigners.union(Set(who)) } else s
  action resume =
    s' = if (s.phase == "reconciled" and s.resumeSigners == resumeRoles)
      { ...s, phase: "resumed" } else s

  action step = any {
    { nondet c = candidates.oneOf() propose(c) },
    { nondet who = Set("author", "reviewer", "emergency").oneOf()
      nondet c = Set(s.proposal, edited).oneOf()
      approve(who, c) },
    approve(authority, s.proposal),
    { nondet who = Set("author", "operator").oneOf()
      nondet c = candidates.oneOf()
      deploy(who, c) },
    deploy("operator", s.proposal),
    freeze, record, suspend,
    { nondet copy = copies.oneOf() restore(copy) },
    reconcile, closePoll, resume,
    { nondet who = Set("authority", "emergency", "operator").oneOf()
      signResume(who, s.checked, s.retained) },
  }

  invariant approvalCurrent = s.approval == none or
    (mutable and s.approval.change == s.proposal and s.approval.reviewer == authority)
  invariant independentlyDeployed = s.active == empty or
    (s.decision.change == s.active and s.operator == "operator" and
     s.decision.reviewer == (if (s.suspendedAt == Set() or Set("suspended", "closedBeforeRepair").contains(s.phase))
       "reviewer" else "emergency"))
  invariant frozenBaseline = Set("voting", "suspended", "closedBeforeRepair").contains(s.phase) implies
    s.active == s.locked and s.active != empty
  invariant emergencyOnly = Set("repaired", "reconciled", "resumed", "cast").contains(s.phase) implies
    s.suspendedAt.contains("freeze") and s.decision.reviewer == "emergency"
  invariant retainedContinuity = (s.suspendedAt != Set() implies
    (s.retained == s.suspendedAt or
      (Set("cast", "closed").contains(s.phase) and s.retained == s.suspendedAt.union(fresh)
       and s.local == s.retained and s.resumeSigners == resumeRoles and s.checked == s.active))) and
    (Set("voting", "suspended", "closedBeforeRepair").contains(s.phase) implies s.local == s.retained)
  invariant reconciledBeforeResume =
    (Set("reconciled", "resumed").contains(s.phase) implies
      s.local == s.suspendedAt and s.checked == s.active) and
    (Set("resumed", "cast").contains(s.phase) implies s.resumeSigners == resumeRoles)

  run reviewedChangeTest = init.then(approve("author", normal)).then(deploy("operator", normal))
    .expect(s.active == empty).then(approve("reviewer", normal)).then(propose(edited))
    .then(approve("reviewer", normal)).then(deploy("operator", edited)).expect(s.active == empty)
    .then(propose(normal)).then(deploy("operator", normal)).expect(s.active == empty)
    .then(approve("reviewer", normal)).then(deploy("operator", config))
    .then(deploy("operator", substitute)).then(deploy("author", normal)).expect(s.active == empty)
    .then(deploy("operator", normal)).then(freeze).expect(s.phase == "voting")

  run emergencyTest = init.then(approve("reviewer", normal)).then(deploy("operator", normal))
    .then(freeze).then(record).then(propose(fix)).then(approve("emergency", fix))
    .then(deploy("operator", fix)).expect(s.active == normal).then(suspend)
    .then(approve("reviewer", fix)).then(deploy("operator", fix)).then(resume)
    .expect(s.phase == "suspended").then(approve("emergency", fix)).then(deploy("operator", fix))
    .then(resume).expect(s.phase == "repaired").then(restore(opening)).then(reconcile)
    .then(resume).expect(s.phase == "repaired").then(restore(accepted)).then(reconcile)
    .then(restore(fork)).then(reconcile).then(resume).expect(s.phase == "repaired")
    .then(restore(accepted)).then(reconcile).then(resume)
    .expect(s.phase == "reconciled")
    .then(signResume("authority", fix, accepted)).then(signResume("emergency", fix, accepted))
    .then(resume).expect(s.phase == "resumed" and s.active == fix and s.local == accepted)
    .then(record).expect(s.phase == "cast" and s.local == accepted.union(fresh) and s.retained == s.local)

  run rollbackTest = init.then(approve("reviewer", normal)).then(deploy("operator", normal))
    .then(freeze).then(record).then(suspend).then(propose(rollback))
    .then(approve("emergency", rollback)).then(deploy("operator", rollback))
    .then(reconcile).then(signResume("operator", rollback, accepted))
    .then(signResume("authority", fix, accepted)).then(signResume("emergency", rollback, fork))
    .expect(s.resumeSigners == Set())
    .then(signResume("authority", rollback, accepted)).then(resume).then(record)
    .expect(s.phase == "reconciled" and s.local == accepted)
    .then(signResume("emergency", rollback, accepted)).then(restore(accepted))
    .then(reconcile).then(resume).expect(s.phase == "reconciled" and s.resumeSigners == Set())
    .then(signResume("authority", rollback, accepted)).then(signResume("emergency", rollback, accepted))
    .then(resume).then(record).expect(s.active == rollback and s.retained == accepted.union(fresh))

  // Both authorities can cite the restored copy and still be wrong: the
  // separately retained evidence must match before either can authorize.
  action tryChanged(copy: Set[str]): bool = restore(copy).then(reconcile)
    .then(signResume("authority", fix, copy)).then(signResume("emergency", fix, copy))
    .then(resume).then(record).expect(s.phase == "repaired" and s.resumeSigners == Set()
      and s.local == copy and s.retained == accepted)
  run discrepanciesTest = init.then(approve("reviewer", normal)).then(deploy("operator", normal))
    .then(freeze).then(record).then(suspend).then(approve("emergency", fix))
    .then(deploy("operator", fix))
    .then(tryChanged(accepted.exclude(Set("ballots")))).then(tryChanged(fork))
    .then(tryChanged(accepted.exclude(Set("revocations")))).then(tryChanged(accepted.exclude(Set("freeze"))))

  run closeWhileSuspendedTest = init.then(approve("reviewer", normal)).then(deploy("operator", normal))
    .then(freeze).then(record).then(suspend).then(approve("emergency", fix)).then(closePoll)
    .then(deploy("operator", fix)).then(reconcile)
    .then(signResume("authority", fix, accepted)).then(signResume("emergency", fix, accepted))
    .then(resume).then(record).then(restore(fork)).then(suspend)
    .expect(s.phase == "closedBeforeRepair" and s.active == normal and s.approval == none
      and s.local == accepted and s.retained == accepted and s.resumeSigners == Set())

  run closedTest = init.then(approve("reviewer", normal)).then(deploy("operator", normal))
    .then(freeze).then(record).then(suspend).then(approve("emergency", fix))
    .then(deploy("operator", fix)).then(reconcile)
    .then(signResume("authority", fix, accepted)).then(signResume("emergency", fix, accepted))
    .then(closePoll).then(resume).then(record).then(suspend).then(restore(opening)).then(reconcile)
    .expect(s.phase == "closed" and s.local == accepted and s.retained == accepted)
}
