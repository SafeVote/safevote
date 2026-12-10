// -*- mode: Bluespec; -*-

/// One scheduled poll, one fixed signed history and one primary transaction
/// at a time. A same-head backup predates the first clock observation.
/// The retained store is independently durable. Coordinated rollback, clock
/// accuracy, evidence verification, signing and liveness are outside this model.
/// Admission means the clock permits a fresh slot, not a witnessed ballot.
module clockRetention {
  pure val opens = 100
  pure val closes = 200
  type State = {
    primary: int, kept: int, phase: str, target: int, event: str,
    // Ghost maximum across all durable writes, never used in a decision.
    peak: int,
  }
  var s: State
  action init = s' = {
    primary: 0, kept: 0, phase: "idle", target: 0, event: "init", peak: 0,
  }
  pure def maximum(a: int, b: int): int = if (a > b) a else b
  pure def stopped(x: State, why: str): State =
    { ...x, phase: "stopped", target: 0, event: why }
  val matched = s.primary == s.kept

  // The first durable write is independent of the uncommitted primary.
  // The head-only variant still preserves the journal's maximum, but
  // incorrectly trusts a restored primary to decide whether voting is open.
  action observe(now: int, primaryFirst: bool, headOnly: bool): bool = all {
    s.phase == "idle",
    s' = if (not(matched) and not(headOnly)) stopped(s, "refused")
      else if (now <= s.primary)
        { ...s, event: if (now == opens and s.primary == opens) "admitted" else "denied" }
      else if (primaryFirst)
        { ...s, phase: "primary", target: now, event: "primary",
          primary: now, peak: maximum(s.peak, now) }
      else
        { ...s, phase: "retained", target: now, event: "retained",
          kept: maximum(s.kept, now), peak: maximum(s.peak, now) },
  }
  action finish = all {
    s.phase == "retained" or s.phase == "primary",
    s' = { ...s, primary: s.target, kept: maximum(s.kept, s.target),
      phase: "idle", target: 0, event: if (s.target == opens) "admitted" else "committed" },
  }

  // Unavailability before the independent write aborts the transaction.
  // A crash between writes loses the uncommitted side, never a durable one.
  action offline = all { s.phase == "idle", s' = stopped(s, "offline") }
  action crash = s' = stopped(s, "crash")
  action restore = all {
    s.phase == "idle" or s.phase == "stopped",
    s' = { ...stopped(s, "restored"), primary: 0 },
  }
  action restart(headOnly: bool): bool = all {
    s.phase == "idle" or s.phase == "stopped",
    s' = if (matched or headOnly) { ...s, phase: "idle", event: "recovered" }
      else stopped(s, "refused"),
  }
  action attempt(primaryFirst: bool, headOnly: bool): bool = any {
    observe(opens, primaryFirst, headOnly), observe(closes, primaryFirst, headOnly),
    finish, offline, crash, restore, restart(headOnly),
  }
  action step = attempt(false, false)
  action stepPrimaryFirst = attempt(true, false)
  action stepHeadOnly = attempt(false, true)

  invariant boundedClocks = Set(s.primary, s.kept, s.target, s.peak).subseteq(Set(0, opens, closes))
  invariant retainedCoversPrimary = s.kept >= s.primary
  invariant durableFloor = s.kept == s.peak
  invariant matchedRecovery = s.event == "recovered" implies matched
  invariant exactCommit = (s.event == "committed" or s.event == "admitted") implies matched
  invariant noLateAdmission = s.event == "admitted" implies s.peak < closes
  observation lostCutoff = s.event == "admitted" and s.peak == closes and s.kept < closes
  observation ignoredCutoff = s.event == "admitted" and s.kept == closes

  run sameHeadTest = init.then(observe(closes, false, false)).then(finish)
    .then(restore).then(restart(false)).expect(s.event == "refused" and s.kept == closes)
  run gapTest = init.then(observe(closes, false, false)).then(crash)
    .then(restart(false)).expect(s.event == "refused" and s.primary == 0 and s.kept == closes)
  run retryTest = init.then(offline).then(restart(false)).expect(s.event == "recovered")
    .then(observe(closes, false, false)).then(finish).then(restart(false))
    .then(observe(opens, false, false)).expect(s.event == "denied" and matched)
  run primaryFirstTest = init.then(observe(closes, true, false)).then(crash)
    .then(restore).then(restart(false)).then(observe(opens, true, false)).then(finish)
    .expect(lostCutoff)
  run headOnlyTest = init.then(observe(closes, false, true)).then(finish)
    .then(restore).then(restart(true)).then(observe(opens, false, true)).then(finish)
    .expect(ignoredCutoff)
}
