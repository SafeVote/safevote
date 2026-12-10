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
  }
  var s: State
  pure val empty = { diff: "", baseline: "", artifact: "" }
  pure val none = { change: empty, reviewer: "" }
  pure val normal = { diff: "A", baseline: "rules", artifact: "build1" }
  pure val edited = { ...normal, diff: "B" }
  pure val config = { ...normal, baseline: "other rules" }
  pure val substitute = { ...normal, artifact: "build2" }
  pure val fix = { diff: "repair", baseline: "updated", artifact: "build3" }
  pure val candidates = Set(normal, edited, config, substitute, fix)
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
    local: Set(), retained: Set(), suspendedAt: Set(), checked: empty,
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
    s' = if (s.phase == "voting") { ...s, local: accepted, retained: accepted } else s
  action suspend =
    s' = if (s.phase == "voting")
      { ...s, phase: "suspended", proposal: fix, approval: none, suspendedAt: s.local }
      else s

  /// A restore can be stale even after a successful reconciliation. Any
  /// restore makes that comparison obsolete, even if the same bytes return.
  action restore(copy: Set[str]): bool =
    s' = if (Set("repaired", "reconciled").contains(s.phase))
      { ...s, phase: "repaired", local: copy, checked: empty } else s
  action reconcile =
    s' = if (s.phase == "repaired" and s.local == s.retained)
      { ...s, phase: "reconciled", checked: s.active } else s
  action resume =
    s' = if (s.phase == "reconciled") { ...s, phase: "resumed" } else s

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
    reconcile, resume,
  }

  invariant approvalCurrent = s.approval == none or
    (mutable and s.approval.change == s.proposal and s.approval.reviewer == authority)
  invariant independentlyDeployed = s.active == empty or
    (s.decision.change == s.active and s.operator == "operator" and
     s.decision.reviewer == (if (s.suspendedAt == Set() or s.phase == "suspended")
       "reviewer" else "emergency"))
  invariant frozenBaseline = Set("voting", "suspended").contains(s.phase) implies
    s.active == s.locked and s.active != empty
  invariant emergencyOnly = Set("repaired", "reconciled", "resumed").contains(s.phase) implies
    s.suspendedAt.contains("freeze") and s.decision.reviewer == "emergency"
  invariant retainedContinuity = (s.suspendedAt != Set() implies s.retained == s.suspendedAt) and
    (Set("voting", "suspended").contains(s.phase) implies s.local == s.retained)
  invariant reconciledBeforeResume = Set("reconciled", "resumed").contains(s.phase) implies
    s.local == s.suspendedAt and s.checked == s.active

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
    .expect(s.phase == "resumed" and s.active == fix and s.local == accepted)
}
