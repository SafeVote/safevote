// -*- mode: Bluespec; -*-

/// Design beyond management.qnt. One fixed election, issuer, approved scope
/// and signer roster. An independent authenticated authority serializes
/// checkpoint updates and admission of new work. It survives host loss and
/// never rolls back. Each role can be withdrawn once and then assigned once
/// to an unused successor. Retiring that successor is final. Accounts are
/// authenticated. Work already started, actual signer custody, cryptography
/// and liveness are out of scope.
module assignmentRecovery {
  pure val roles = Set("registrar", "operator")
  pure val successors = Set("C", "D")
  pure def original(role: str): str = if (role == "registrar") "A" else "B"
  type Checkpoint = {
    serial: int, registrar: str, operator: str, registrarSuccessor: str, operatorSuccessor: str,
  }
  pure val initial = { serial: 0, registrar: "A", operator: "B",
    registrarSuccessor: "", operatorSuccessor: "" }
  pure val missing = { ...initial, serial: -1, registrar: "", operator: "" }
  pure def holder(c: Checkpoint, role: str): str =
    if (role == "registrar") c.registrar else c.operator

  pure def successor(c: Checkpoint, role: str): str =
    if (role == "registrar") c.registrarSuccessor else c.operatorSuccessor

  type Grant = { role: str, account: str, serial: int, host: int }
  type State = {
    authority: Checkpoint, disk: Checkpoint, host: int, ready: bool,
    // One callback retained even after loss of the original host.
    retained: Set[Grant],
    // Observations only. Check each successful opening, issue or invocation
    // before the next transition can advance the checkpoint.
    withdrawn: Set[str], retired: Set[str], writes: int, opened: bool, admitted: Set[Grant],
  }
  var s: State
  action init = s' = { authority: initial, disk: initial, host: 0, ready: true,
    retained: Set(), withdrawn: Set(), retired: Set(), writes: 0, opened: true, admitted: Set() }
  val quiet = { ...s, opened: false, admitted: Set() }

  /// A competing proposal may name an obsolete predecessor. Each accepted
  /// write changes one role at the authority. The host copy can lag behind.
  action change(prior: Checkpoint, role: str, account: str): bool = {
    val previous = holder(prior, role)
    val revoke = previous != "" and account == ""
    val takeover = previous == "" and successor(prior, role) == ""
      and successors.contains(account)
      and account != prior.registrarSuccessor and account != prior.operatorSuccessor
    // A withdrawal clears only the live account. The checkpoint must
    // retain the old successor even when both roles are now vacant.
    val saved = if (takeover) account else successor(prior, role)
    val updated = if (role == "registrar")
      { ...prior, serial: prior.serial + 1, registrar: account, registrarSuccessor: saved }
      else { ...prior, serial: prior.serial + 1, operator: account, operatorSuccessor: saved }
    s' = if (prior == s.authority and (revoke or takeover))
      { ...quiet, authority: updated, writes: s.writes + 1,
        withdrawn: if (revoke) s.withdrawn.union(Set(role)) else s.withdrawn,
        retired: if (revoke and successors.contains(previous))
          s.retired.union(Set(previous)) else s.retired }
      else quiet
  }

  /// The latest durable local copy, an earlier backup or no local data
  /// can survive. Replacing local state always requires a fresh check.
  action copyCurrent = s' = { ...quiet, disk: s.authority, ready: false }
  action restart(backup: Checkpoint): bool = all {
    s.host == 0,
    s' = { ...quiet, host: 1, disk: backup, ready: false },
  }
  action recover(reachable: bool, signers: bool): bool = {
    val ok = reachable and signers and s.disk == s.authority
    s' = { ...quiet, ready: ok, opened: ok }
  }

  /// A running host can miss a withdrawal. Both issuing and invoking a
  /// grant require a fresh comparison with the whole independent copy.
  val current = s.ready and s.disk == s.authority
  action issue(role: str, account: str): bool = {
    val g = { role: role, account: account, serial: s.disk.serial, host: s.host }
    s' = if (current and account != "" and holder(s.disk, role) == account)
      { ...quiet, retained: Set(g), admitted: Set(g) } else quiet
  }
  action invoke(g: Grant, requested: str): bool = all {
    s.retained.contains(g),
    s' = if (current and g.host == s.host and g.serial == s.disk.serial
        and g.role == requested and holder(s.disk, requested) == g.account)
      { ...quiet, admitted: Set({ ...g, role: requested }) } else quiet,
  }

  action step = any {
    { nondet prior = Set(s.authority, s.disk).oneOf()
      nondet role = roles.oneOf()
      nondet account = Set("", "A", "B", "C", "D").oneOf()
      change(prior, role, account) },
    copyCurrent,
    { nondet backup = Set(s.disk, initial, missing,
        { ...s.authority, registrar: s.authority.operator, operator: s.authority.registrar }).oneOf()
      restart(backup) },
    recover(true, true), recover(false, true), recover(true, false),
    { nondet role = roles.oneOf()
      nondet account = Set("A", "B", "C", "D").oneOf()
      issue(role, account) },
    { nondet g = s.retained.oneOf()
      nondet requested = roles.oneOf()
      invoke(g, requested) },
  }

  invariant rolesSeparated = s.authority.registrar == "" or s.authority.registrar != s.authority.operator
  invariant withdrawBeforeTakeover = roles.forall(role =>
    if (s.withdrawn.contains(role))
      holder(s.authority, role) == "" or
        (successors.contains(holder(s.authority, role)) and
          holder(s.authority, role) == successor(s.authority, role))
    else holder(s.authority, role) == original(role))
  invariant currentServiceOnly = (s.opened or s.admitted != Set()) implies
    (s.ready and s.disk == s.authority)
  invariant noStaleGrants = s.admitted.forall(g => g.host == s.host and g.serial == s.authority.serial)
  invariant onlyAssignedAccount = s.admitted.forall(g =>
    g.account != "" and holder(s.authority, g.role) == g.account)
  invariant permanentRetirement = s.retired.forall(account =>
    roles.exists(role => successor(s.authority, role) == account and holder(s.authority, role) == "")
      and roles.forall(role => holder(s.authority, role) != account)
      and s.admitted.forall(g => g.account != account))
  pure def phase(c: Checkpoint, role: str): int =
    (if (successor(c, role) == "") 0 else 2) + (if (holder(c, role) == "") 1 else 0)
  invariant serializedCheckpoints =
    s.authority.serial == s.writes and
    s.authority.serial == phase(s.authority, "registrar") + phase(s.authority, "operator")

  pure val old = { role: "registrar", account: "A", serial: 0, host: 0 }
  run successionTest = init.then(issue("registrar", "A"))
    .then(change(initial, "registrar", "C")).expect(s.authority == initial)
    .then(change(initial, "registrar", "")).then(invoke(old, "registrar"))
    .expect(s.admitted == Set()).then(change(s.authority, "registrar", "C"))
    .then(copyCurrent).then(recover(true, true)).then(invoke(old, "registrar"))
    .expect(s.admitted == Set()).then(issue("registrar", "A")).expect(s.admitted == Set())
    .then(issue("registrar", "C")).expect(s.admitted != Set())

  run competingUpdatesTest = init.then(change(initial, "operator", ""))
    .then(change(initial, "registrar", "")).expect(s.authority.registrar == "A")
    .then(change(s.authority, "operator", "C")).then(change(s.authority, "registrar", ""))
    .then(change(s.authority, "registrar", "C")).expect(s.authority.registrar == "")
    .then(change(s.authority, "registrar", "D")).expect(s.authority ==
      { serial: 4, registrar: "D", operator: "C", registrarSuccessor: "D", operatorSuccessor: "C" })

  run restartTest = init.then(issue("registrar", "A")).then(invoke(old, "operator"))
    .expect(s.admitted == Set()).then(restart(s.disk)).then(recover(false, true))
    .expect(not(s.ready)).then(recover(true, false)).expect(not(s.ready))
    .then(recover(true, true)).expect(s.ready).then(invoke(old, "registrar"))
    .expect(s.admitted == Set()).then(issue("registrar", "A")).expect(s.admitted != Set())

  run rollbackTest = init.then(change(initial, "operator", "")).then(copyCurrent)
    .then(restart(initial)).then(recover(true, true)).expect(not(s.ready))
    .then(issue("operator", "B")).expect(s.admitted == Set())
    .then(copyCurrent).then(recover(true, true)).expect(s.ready)
    .then(issue("operator", "B")).expect(s.admitted == Set())
    .then(issue("registrar", "A")).expect(s.admitted != Set())

  run sameSerialTest = init.then(restart({ ...initial, registrar: "B", operator: "A" }))
    .then(recover(true, true)).expect(not(s.ready))

  run lostCopyTest = init.then(change(initial, "operator", "")).then(restart(missing))
    .then(recover(true, true)).expect(not(s.ready)).then(copyCurrent)
    .then(recover(true, true)).expect(s.ready and s.disk.operator == "")
    .then(issue("operator", "B")).expect(s.admitted == Set())
    .then(issue("registrar", "A")).expect(s.admitted != Set())

  run retirementTest = init.then(change(initial, "registrar", ""))
    .then(change(s.authority, "registrar", "C")).then(copyCurrent).then(recover(true, true))
    .then(issue("registrar", "C")).expect(s.admitted != Set())
    .then(change(s.authority, "registrar", "")).then(copyCurrent).then(recover(true, true))
    .then(invoke({ role: "registrar", account: "C", serial: 2, host: 0 }, "registrar"))
    .expect(s.admitted == Set() and s.authority.registrarSuccessor == "C")
    .then(change(s.authority, "registrar", "D")).expect(s.authority.registrar == "")
    .then(change(s.authority, "operator", "")).then(change(s.authority, "operator", "C"))
    .expect(s.authority.operator == "" and s.authority.serial == 4)
    .then(change(s.authority, "operator", "D")).expect(s.authority.operator == "D")
}

// One pending credential replacement. Both signature parts reached the
// original signer file but the recorder has no winner. The independent
// reservation still pins that file. A role change may finish before the
// supervisor stops. All three role records survive and agree on restart.
// Once lost, this file never returns. Completed and acknowledged appends
// have no such pending obligation and are outside this refinement.
module assignmentSigner {
  import assignmentRecovery.*

  var saved: bool
  action initSigner = all { init, saved' = true }
  action handover(account: str): bool = all {
    s.host == 0, change(s.authority, "registrar", account), saved' = saved,
  }
  action stop(kept: bool): bool = all { restart(s.authority), saved' = kept }
  action reconnect(rolesOnly: bool): bool = all {
    s.host == 1, not(s.ready), recover(true, saved or rolesOnly), saved' = saved,
  }
  action grantTo(account: str): bool = all {
    issue("registrar",account), saved' = saved,
  }
  action retainedGrant = all { invoke(old,"registrar"), saved' = saved }
  action exercise(rolesOnly: bool): bool = any {
    handover(""), handover("C"), stop(false), stop(true),
    reconnect(rolesOnly), grantTo("A"), grantTo("C"), retainedGrant,
  }
  action stepSigner = exercise(false)
  action stepRolesOnly = exercise(true)

  invariant pendingEvidence = (s.ready or s.opened or s.admitted != Set()) implies saved
  observation successorWithoutSigner = not(saved) and s.admitted.exists(g => g.account == "C")

  run handedOver = initSigner.then(grantTo("A")).then(handover("")).then(handover("C"))
  run signerLostTest = handedOver.then(stop(false)).then(reconnect(false)).expect(not(s.ready))
    .then(retainedGrant).expect(s.admitted == Set()).then(reconnect(false)).expect(not(s.ready))
    .then(grantTo("C")).expect(s.admitted == Set())
  run signerRetainedTest = handedOver.then(stop(true)).then(reconnect(false)).expect(s.opened)
    .then(retainedGrant).expect(s.admitted == Set()).then(grantTo("C")).expect(s.admitted != Set())
  run signerRolesOnlyTest = handedOver.then(stop(false)).then(reconnect(true)).expect(s.opened)
    .then(grantTo("C")).expect(successorWithoutSigner)
}
