// -*- mode: Bluespec; -*-

/// Proposed Format 2 admission policy, not a model of a deployed clock.
/// One authenticated, unamended definition fixes the half-open interval
/// [1,3). A and B are distinct valid signed packets competing for one log
/// position. Each packet stands for its complete bytes and its unique receipt.
/// Time can jump either way between any two atomic decisions.
module admissionWindow {
  pure val opens = 1
  pure val closes = 3
  type State = {
    now: int, high: int, checking: Set[str],
    slot: str, saved: str, frozenAt: str, reply: str,
    // Ghost observations used only to check safety.
    sawEnd: bool, reservedAt: int, priorHigh: int, afterEnd: bool,
  }
  var s: State
  action init = s' = {
    now: 0, high: 0, checking: Set(), slot: "", saved: "", frozenAt: "-", reply: "",
    sawEnd: false, reservedAt: -1, priorHigh: 0, afterEnd: false,
  }

  action tick(t: int): bool = s' = { ...s, now: t }
  action restart = s' = { ...s, checking: Set(), reply: "" }

  // The first observation of the deadline sticks even on refusal. Losing
  // just this update models rolling back a transaction that returns an error.
  pure def observe(x: State, lose: bool): State = {
    val high = if (x.now < x.high or (lose and x.now >= closes)) x.high else x.now
    { ...x, high: high, sawEnd: x.sawEnd or x.now >= closes }
  }
  pure def allowed(x: State): bool =
    opens <= x.now and x.now < closes and x.high <= x.now

  // A committed receipt survives a stale head. Draining an exact pending
  // slot requires the current head. A stale refusal still records time.
  action dispatch(p: str, current: bool, lose: bool): bool = {
    val read = observe(s, lose)
    s' = if (s.saved == p) { ...s, reply: s.saved }
      else if (s.slot == p and current) { ...s, reply: "" }
      else if (current and allowed(read) and s.frozenAt == "-" and s.slot == "")
        { ...read, checking: s.checking.union(Set(p)), reply: "" }
      else { ...read, reply: "" }
  }

  // A proposal can spend arbitrary time checking outside the lock. Under
  // the second lock recheck the winning bytes, head, freeze and clock.
  action reserve(p: str, dispatchOnly: bool, lose: bool): bool = {
    val done = { ...s, checking: s.checking.exclude(Set(p)), reply: "" }
    val read = if (dispatchOnly) done else observe(done, lose)
    all {
      s.checking.contains(p),
      s' = if (s.saved == p) { ...done, reply: s.saved }
        else if (s.slot == p) done
        else if (s.slot == "" and s.frozenAt == "-" and (dispatchOnly or allowed(read)))
          { ...read, slot: p, reservedAt: s.now, priorHigh: s.high, afterEnd: s.sawEnd }
        else read,
    }
  }

  // A signed response can arrive after cutoff or restart. It completes
  // only the exact reservation and never claims a new position.
  val pending = s.slot != "" and s.saved == ""
  action commit = all { pending, s' = { ...s, saved: s.slot, reply: s.slot } }
  action freeze(lose: bool): bool = {
    val read = observe(s, lose)
    s' = if (s.now >= closes and not(pending) and s.frozenAt == "-")
      { ...read, frozenAt: s.saved } else read
  }

  action attempt(dispatchOnly: bool, lose: bool): bool = {
    nondet p = Set("A", "B").oneOf()
    nondet t = Set(0, 1, 2, 3).oneOf()
    any {
      tick(t), restart, dispatch(p, true, lose), dispatch(p, false, lose),
      reserve(p, dispatchOnly, lose), commit, freeze(lose),
    }
  }
  action step = attempt(false, false)
  action stepDispatchOnly = attempt(true, false)
  action stepLostLatch = attempt(false, true)

  invariant insideWindow = s.slot == "" or (opens <= s.reservedAt and s.reservedAt < closes)
  invariant noBackdating = s.slot == "" or s.reservedAt >= s.priorHigh
  invariant cutoffDurable = s.sawEnd implies s.high >= closes
  invariant noNewSlotAfterEnd = not(s.afterEnd)
  invariant committedReservation = s.saved == "" or s.saved == s.slot
  invariant receiptBacked = s.reply == "" or s.reply == s.saved
  invariant freezeFixed = s.frozenAt == "-" or (not(pending) and s.frozenAt == s.saved)

  observation lateReservation = s.reservedAt >= closes
  observation reopenedAfterRollback = s.afterEnd and s.reservedAt < closes

  run preOpenTest = init.then(dispatch("A", true, false)).expect(s.checking == Set())
    .then(tick(1)).then(dispatch("A", true, false)).then(reserve("A", false, false)).expect(pending)
  run concurrentTest = init.then(tick(1)).then(dispatch("A", true, false))
    .then(dispatch("B", false, false)).expect(s.checking == Set("A"))
    .then(dispatch("B", true, false)).expect(s.checking == Set("A", "B"))
    .then(reserve("B", false, false)).expect(s.slot == "B" and s.checking == Set("A"))
    .then(reserve("A", false, false)).expect(s.slot == "B" and s.checking == Set())
  run crossingTest = init.then(tick(1)).then(dispatch("A", true, false)).then(tick(3))
    .then(reserve("A", false, false)).expect(s.high == 3 and s.slot == "")
  run skewTest = init.then(tick(2)).then(dispatch("A", true, false)).then(tick(1))
    .then(reserve("A", false, false)).expect(s.slot == "")
    .then(tick(2)).then(dispatch("A", true, false)).then(reserve("A", false, false)).expect(pending)
  run staleAtCutoffTest = init.then(tick(3)).then(dispatch("B", false, false))
    .then(restart).then(tick(1)).then(dispatch("A", true, false)).expect(s.checking == Set())
    .then(freeze(false)).expect(s.frozenAt == "-")
  run stalePendingTest = init.then(tick(1)).then(dispatch("B", true, false))
    .then(reserve("B", false, false)).then(tick(3))
    .then(dispatch("B", true, false)).expect(pending and s.high == 1)
    .then(dispatch("B", false, false)).expect(pending and s.high == 3 and s.reply == "")
    .then(restart).then(tick(2)).then(commit).expect(s.saved == "B" and s.high == 3)
    .then(freeze(false)).expect(s.frozenAt == "-")
  run drainTest = init.then(tick(1)).then(dispatch("A", true, false)).then(reserve("A", false, false))
    .then(tick(3)).then(freeze(false)).expect(pending and s.frozenAt == "-" and s.high == 3)
    .then(restart).then(commit).then(freeze(false)).expect(s.frozenAt == "A")
    .then(restart).then(tick(0)).then(dispatch("A", false, false)).expect(s.reply == "A")
    .then(dispatch("B", true, false)).expect(s.reply == "" and s.saved == "A")
  run emptyFreezeTest = init.then(tick(1)).then(dispatch("B", true, false))
    .then(tick(3)).then(freeze(false)).then(reserve("B", false, false))
    .expect(s.frozenAt == "" and s.slot == "")
  run dispatchOnlyTest = init.then(tick(1)).then(dispatch("A", true, false))
    .then(tick(3)).then(reserve("A", true, false)).expect(lateReservation)
  run lostLatchTest = init.then(tick(3)).then(dispatch("B", false, true))
    .then(restart).then(tick(1)).then(dispatch("A", true, true))
    .then(reserve("A", false, true)).expect(reopenedAfterRollback)
}
