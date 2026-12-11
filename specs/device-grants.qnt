// One retained envelope and its matching unlock grant. A and B are
// independent processes with valid messages for the same assignment.
// Each spend is one atomic comparison plus commit in consumeDevice.
// Restores replace a folder with its original unspent state between steps.
module deviceGrants {
  type State = {
    device: bool, unlock: bool, // true means spent
    jobs: str -> str,
    restoredDevice: bool, restoredUnlock: bool,
    // Only the checkpoint lanes use this durable owner and the two observations.
    owner: str, spends: int, abandoned: bool,
    // Observations only. Count successful commits and calls up to two.
    unlocks: int, grants: int, calls: int, stranded: bool,
  }
  pure val closed = Map("A" -> "", "B" -> "")
  pure def inc(n: int): int = if (n == 0) 1 else 2
  var s: State
  action init = s' = {
    device: false, unlock: false, jobs: closed,
    restoredDevice: false, restoredUnlock: false,
    owner: "", spends: 0, abandoned: false,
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
  action dispatch(p: str, phase: str): bool = all {
    s.jobs.get(p) == phase,
    s' = { ...s, calls: inc(s.calls), jobs: s.jobs.set(p, "") },
  }
  action sign(p: str): bool = dispatch(p, "granted")
  val livePermit = s.jobs.get("A") == "permitted" or s.jobs.get("B") == "permitted"
  action stop(p: str): bool = s' = { ...s, jobs: s.jobs.set(p, ""),
    abandoned: s.abandoned or s.jobs.get(p) == "permitted" }
  // All handles lost in the gap between the first two commits. Until the
  // unlock folder itself rolls back, nobody can complete the first grant.
  action restart = s' = { ...s, jobs: closed, stranded: s.unlock and s.grants == 0,
    abandoned: s.abandoned or livePermit }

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

  // Both local folders can roll back here. Completing both commits
  // only qualifies a process to request the independent, atomic spend.
  // An unavailable authority before commit is equivalent to stop(p).
  // A lost successful reply burns the grant without issuing a permit.
  action claim(p: str, delivered: bool): bool = all {
    s.jobs.get(p) == "granted",
    s' = if (s.owner != "") { ...s, jobs: s.jobs.set(p, "") }
      else { ...s, owner: p, spends: inc(s.spends), abandoned: s.abandoned or not(delivered),
        jobs: s.jobs.set(p, if (delivered) "permitted" else "") },
  }
  action usePermit(p: str): bool = dispatch(p, "permitted")
  action restoreCheckpoint = all {
    s.owner != "",
    s' = { ...s, owner: "" },
  }
  action stepCheckpoint = {
    nondet p = Set("A", "B").oneOf()
    any {
      readDevice(p), readUnlock(p), check(p), spendUnlock(p), spendDevice(p),
      claim(p, true), claim(p, false), usePermit(p), stop(p), restart,
      restoreDevice(true), restoreUnlock(true),
    }
  }
  action stepCheckpointRestore = any { stepCheckpoint, restoreCheckpoint }

  invariant oneGrant = s.grants <= 1
  invariant oneCall = s.calls <= 1
  invariant spentMarker = s.grants > 0 implies s.device or s.unlock
  invariant orderedSpends = s.calls <= s.grants and s.grants <= s.unlocks
  invariant gapBlocks = s.stranded implies s.grants == 0 and s.calls == 0
  invariant bothRequired = s.grants == 2 implies s.restoredDevice and s.restoredUnlock
  invariant checkpointOrder = s.calls <= s.spends and s.spends <= s.grants
  invariant oneSpend = s.spends <= 1 and (s.spends > 0 implies s.owner != "")
  invariant callerOnly = Set("A", "B").forall(p =>
    s.jobs.get(p) == "permitted" implies s.owner == p and s.calls == 0)
  invariant lostBlocks = s.abandoned implies not(livePermit) and s.calls == 0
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

  // A and B may each reach the independent spend, even concurrently.
  run localTwice = granted.then(restoreDevice(true)).then(restoreUnlock(true))
    .then(readDevice("B")).then(readUnlock("B")).then(check("B"))
    .then(spendUnlock("B")).then(spendDevice("B"))
  run checkpointRaceTest = localTwice.then(claim("B", true)).then(claim("A", true))
    .expect(s.jobs.get("B") == "permitted" and s.jobs.get("A") == "")
    .then(usePermit("B")).expect(s.calls == 1 and s.grants == 2 and s.spends == 1)
  run checkpointLostTest = localTwice.then(claim("A", false)).then(claim("B", true))
    .expect(s.jobs == closed and s.owner == "A" and s.abandoned and s.calls == 0)
  run checkpointCrashTest = localTwice.then(claim("A", true)).then(stop("A"))
    .then(claim("B", true)).expect(s.jobs == closed and s.abandoned and s.calls == 0)
  run checkpointRestartTest = granted.then(claim("A", true)).then(restart)
    .then(restoreDevice(true)).then(restoreUnlock(true))
    .then(readDevice("A")).then(readUnlock("A")).then(check("A"))
    .then(spendUnlock("A")).then(spendDevice("A")).then(claim("A", true))
    .expect(s.jobs == closed and s.spends == 1 and s.abandoned and s.calls == 0)
  run checkpointBeforeTest = localTwice.then(stop("A")).then(claim("B", true))
    .then(usePermit("B")).expect(s.calls == 1 and s.owner == "B")
  run checkpointRollbackTest = localTwice.then(claim("A", true)).then(restoreCheckpoint)
    .then(claim("B", true)).then(usePermit("B")).then(usePermit("A")).expect(doubleUse)
}
