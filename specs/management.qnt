// -*- mode: Bluespec; -*-

/// remote/organizer/management.ts and scripts/dev/poll.ts. Two independent
/// roles, one supervised restart, at most one lookup and one running callback
/// per role at a time. A callback stands for review, the assigned operation
/// or the operator's report. Directory checks and registering work are
/// synchronous. Authentication, storage recovery and progress are outside
/// this model. Retained grants can be tried again even after the restart.
module management {
  pure val roles = Set("registrar", "operator")
  type Grant = { role: str, binding: int }
  type Event = { grant: Grant, requested: str }
  type State = {
    binding: int, draining: bool, enabled: Set[str],
    looking: Set[Grant], retained: Set[Grant], running: Set[Grant],
    // Observations only. A start includes entry into the authorizer, release
    // of a grant after lookup, or admission of a guarded callback.
    withdrawn: Set[str], started: Set[Event],
  }
  var s: State
  action init = s' = {
    binding: 0, draining: false, enabled: roles,
    looking: Set(), retained: Set(), running: Set(),
    withdrawn: Set(), started: Set(),
  }

  pure def grant(role: str, binding: int): Grant = { role: role, binding: binding }
  pure def event(g: Grant, requested: str): Set[Event] = Set({ grant: g, requested: requested })
  def live(g: Grant): bool =
    not(s.draining) and g.binding == s.binding and s.enabled.contains(g.role)

  action lookup(g: Grant): bool = all {
    not(s.looking.contains(g)),
    s' = if (live(g)) { ...s, looking: s.looking.union(Set(g)), started: event(g, g.role) }
      else { ...s, started: Set() },
  }

  /// The authorizer can return a different role or complete after withdrawal.
  /// Recheck the binding before making any of its methods available.
  action resolve(g: Grant, returned: str): bool = {
    val give = returned == g.role and live(g)
    val result = grant(returned, g.binding)
    all {
      s.looking.contains(g),
      s' = { ...s, looking: s.looking.exclude(Set(g)),
        retained: if (give) s.retained.union(Set(result)) else s.retained,
        started: if (give) event(result, g.role) else Set() },
    }
  }

  /// A retained callback belongs to the binding that issued it. It cannot
  /// borrow the replacement binding's liveness or another role's authority.
  action invoke(g: Grant, requested: str): bool = all {
    s.retained.contains(g), not(s.running.contains(g)),
    s' = if (requested == g.role and live(g))
      { ...s, running: s.running.union(Set(g)), started: event(g, requested) }
      else { ...s, started: Set() },
  }

  action complete(g: Grant): bool = all {
    s.running.contains(g),
    s' = { ...s, running: s.running.exclude(Set(g)), started: Set() },
  }

  action revoke(role: str): bool = all {
    not(s.draining), s.enabled.contains(role),
    s' = { ...s, enabled: s.enabled.exclude(Set(role)),
      withdrawn: s.withdrawn.union(Set(role)), started: Set() },
  }

  action drain = all {
    s.binding == 0, not(s.draining),
    s' = { ...s, draining: true, started: Set() },
  }

  /// Release the old store only after all tracked work has settled. The
  /// supervisor refuses a restored directory that re-enables a revoked role.
  action reopen(restored: Set[str]): bool = all {
    s.draining,
    s' = if (s.looking == Set() and s.running == Set() and restored == s.enabled)
      { ...s, binding: 1, draining: false, enabled: restored, started: Set() }
      else { ...s, started: Set() },
  }

  action step = any {
    { nondet r = roles.oneOf()
      nondet b = Set(0, s.binding).oneOf()
      lookup(grant(r, b)) },
    { nondet g = s.looking.oneOf()
      nondet r = roles.oneOf()
      resolve(g, r) },
    { nondet g = s.retained.oneOf()
      nondet r = roles.oneOf()
      invoke(g, r) },
    { nondet g = s.running.oneOf()
      complete(g) },
    { nondet r = roles.oneOf()
      revoke(r) },
    drain, reopen(s.enabled), reopen(roles),
  }

  invariant independentRevocation = s.enabled == roles.exclude(s.withdrawn)
  invariant noRevokedStarts = s.started.forall(e => not(s.withdrawn.contains(e.grant.role)))
  invariant noStaleStarts = s.started.forall(e => not(s.draining) and e.grant.binding == s.binding)
  invariant noCrossRole = s.started.forall(e => e.grant.role == e.requested)
  invariant drainedBeforeReopen = s.looking.union(s.running).forall(g => g.binding == s.binding)

  pure val registrar = grant("registrar", 0)
  pure val operator = grant("operator", 0)
  pure val successor = grant("operator", 1)

  run delayedRevocationTest = init.then(lookup(registrar)).then(lookup(operator))
    .then(revoke("registrar")).then(resolve(registrar, "registrar"))
    .expect(s.retained == Set()).then(resolve(operator, "operator"))
    .then(invoke(operator, "operator")).expect(s.running == Set(operator))

  run wrongRoleTest = init.then(lookup(operator)).then(resolve(operator, "registrar"))
    .expect(s.retained == Set()).then(lookup(registrar)).then(resolve(registrar, "registrar"))
    .then(invoke(registrar, "operator")).expect(s.running == Set())

  run retainedRevocationTest = init.then(lookup(registrar)).then(resolve(registrar, "registrar"))
    .then(invoke(registrar, "registrar")).then(revoke("registrar"))
    .expect(s.running == Set(registrar)).then(complete(registrar))
    .then(invoke(registrar, "registrar")).expect(s.running == Set())
    .then(drain).then(reopen(roles)).expect(s.draining).then(reopen(Set("operator")))
    .then(lookup(grant("registrar", 1))).expect(s.looking == Set())
    .then(lookup(successor)).then(resolve(successor, "operator"))
    .then(invoke(successor, "operator")).expect(s.running == Set(successor))

  run drainTest = init.then(lookup(operator)).then(resolve(operator, "operator"))
    .then(invoke(operator, "operator")).then(lookup(registrar)).then(drain)
    .then(reopen(roles)).expect(s.draining).then(complete(operator)).then(reopen(roles)).expect(s.draining)
    .then(invoke(operator, "operator")).expect(s.running == Set())
    .then(resolve(registrar, "registrar")).expect(s.retained == Set(operator))
    .then(reopen(roles)).then(invoke(operator, "operator")).then(lookup(operator))
    .expect(s.running == Set() and s.looking == Set())
    .then(lookup(successor)).then(resolve(successor, "operator"))
    .then(invoke(successor, "operator")).expect(s.running == Set(successor))
}
