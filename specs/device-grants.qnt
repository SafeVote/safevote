// One retained envelope and its matching unlock grant. A and B are
// independent processes with valid messages for the same assignment.
// Each spend is one atomic comparison plus commit in consumeDevice.
// Restores replace a folder with its original unspent state between steps.
module deviceGrants {
  type State = {
    device: bool, unlock: bool, // true means spent
    jobs: str -> str,
    restoredDevice: bool, restoredUnlock: bool,
    // Observations only. Count successful commits and calls up to two.
    unlocks: int, grants: int, calls: int, stranded: bool,
  }
  pure val closed = Map("A" -> "", "B" -> "")
  pure def inc(n: int): int = if (n == 0) 1 else 2
  var s: State
  action init = s' = {
    device: false, unlock: false, jobs: closed,
    restoredDevice: false, restoredUnlock: false,
    unlocks: 0, grants: 0, calls: 0, stranded: false,
  }

  // readDevice first reads the envelope, then the matching unlock digest.
  // A pre-opened copy is only a snapshot. Before spending, consumeDevice
  // checks the device again. Each of these reads can go stale.
  action readDevice(p: str): bool = all {
    s.jobs.get(p) == "",
    s' = if (s.device) s else { ...s, jobs: s.jobs.set(p, "read") },
  }
  action readUnlock(p: str): bool = all {
    s.jobs.get(p) == "read",
    s' = { ...s, jobs: s.jobs.set(p, if (s.unlock) "" else "open") },
  }
  action check(p: str): bool = all {
    s.jobs.get(p) == "open",
    s' = { ...s, jobs: s.jobs.set(p, if (s.device) "" else "checked") },
  }
  action spendUnlock(p: str): bool = all {
    s.jobs.get(p) == "checked",
    s' = if (s.unlock) { ...s, jobs: s.jobs.set(p, "") }
      else { ...s, unlock: true, unlocks: inc(s.unlocks), jobs: s.jobs.set(p, "first") },
  }
  action spendDevice(p: str): bool = all {
    s.jobs.get(p) == "first",
    s' = if (s.device) { ...s, jobs: s.jobs.set(p, "") }
      else { ...s, device: true, grants: inc(s.grants), jobs: s.jobs.set(p, "granted") },
  }
  action sign(p: str): bool = all {
    s.jobs.get(p) == "granted",
    s' = { ...s, calls: inc(s.calls), jobs: s.jobs.set(p, "") },
  }
  action stop(p: str): bool = s' = { ...s, jobs: s.jobs.set(p, "") }
  // All handles lost in the gap between the first two commits. Until the
  // unlock folder itself rolls back, nobody can complete the first grant.
  action restart = s' = { ...s, jobs: closed, stranded: s.unlock and s.grants == 0 }

  // Strict runs may roll either folder back repeatedly, but one and the
  // same folder has to survive throughout. The control relaxes only this.
  action restoreDevice(both: bool): bool = all {
    s.device, both or not(s.restoredUnlock),
    s' = { ...s, device: false, restoredDevice: true },
  }
  action restoreUnlock(both: bool): bool = all {
    s.unlock, both or not(s.restoredDevice),
    s' = { ...s, unlock: false, restoredUnlock: true, stranded: false },
  }
  action attempt(both: bool): bool = {
    nondet p = Set("A", "B").oneOf()
    any {
      readDevice(p), readUnlock(p), check(p), spendUnlock(p), spendDevice(p),
      sign(p), stop(p), restart, restoreDevice(both), restoreUnlock(both),
    }
  }
  action step = attempt(false)
  action stepRestore = attempt(true)

  invariant oneGrant = s.grants <= 1
  invariant oneCall = s.calls <= 1
  invariant spentMarker = s.grants > 0 implies s.device or s.unlock
  invariant orderedSpends = s.calls <= s.grants and s.grants <= s.unlocks
  invariant gapBlocks = s.stranded implies s.grants == 0 and s.calls == 0
  invariant bothRequired = s.grants == 2 implies s.restoredDevice and s.restoredUnlock
  observation doubleUse = s.calls == 2

  run opened = init.then(readDevice("A")).then(readUnlock("A")).then(check("A"))
  run first = opened.then(spendUnlock("A"))
  run granted = first.then(spendDevice("A"))
  run signed = granted.then(sign("A")).then(restart)
  run bothReady = opened.then(readDevice("B")).then(readUnlock("B")).then(check("B"))

  run beforeCommitTest = opened.then(restart).then(readDevice("B")).then(readUnlock("B"))
    .then(check("B")).then(spendUnlock("B")).then(spendDevice("B")).then(sign("B"))
    .expect(s.calls == 1)
  run gapTest = first.then(restart).then(readDevice("B")).then(readUnlock("B"))
    .expect(s.stranded and s.jobs == closed and s.unlock and not(s.device) and s.calls == 0)
  run beforeKeyTest = granted.then(restart).then(readDevice("B"))
    .expect(s.jobs == closed and s.device and s.unlock and s.calls == 0)
  run staleReaderTest = bothReady.then(spendUnlock("A")).then(stop("A"))
    .then(spendUnlock("B")).expect(s.jobs == closed and s.grants == 0)
  run deviceRestoreTest = signed.then(restoreDevice(false)).then(readDevice("B"))
    .then(readUnlock("B")).expect(s.jobs == closed and s.calls == 1 and s.unlock)
  run unlockRestoreTest = signed.then(restoreUnlock(false)).then(readDevice("B"))
    .expect(s.jobs == closed and s.calls == 1 and s.device)
  // Restoring only the unlock copy can let two callers win the first CAS.
  // The surviving device still allows only one complete grant.
  run competingTest = bothReady.then(spendUnlock("A")).then(restoreUnlock(false))
    .then(spendUnlock("B")).then(spendDevice("B")).then(spendDevice("A")).then(sign("B"))
    .expect(s.jobs == closed and s.unlocks == 2 and s.grants == 1 and s.calls == 1)
  run gapRestoreTest = first.then(restart).then(restoreUnlock(false))
    .then(readDevice("B")).then(readUnlock("B")).then(check("B"))
    .then(spendUnlock("B")).then(spendDevice("B")).then(sign("B"))
    .expect(s.calls == 1 and s.grants == 1)
  run coordinatedTest = signed.then(restoreUnlock(true)).then(restoreDevice(true))
    .then(readDevice("B")).then(readUnlock("B")).then(check("B"))
    .then(spendUnlock("B")).then(spendDevice("B")).then(sign("B")).expect(doubleUse)
  run successiveTest = signed.then(restoreDevice(true)).then(readDevice("B")).then(readUnlock("B"))
    .expect(s.jobs == closed and s.calls == 1)
    .then(restoreUnlock(true)).then(readDevice("B")).then(readUnlock("B")).then(check("B"))
    .then(spendUnlock("B")).then(spendDevice("B")).then(sign("B")).expect(doubleUse)
}
