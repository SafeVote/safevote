// -*- mode: Bluespec; -*-

/// remote/format2/retained-store.ts and prefix.ts, one poll and one reply in
/// flight. Each name denotes exact authenticated history bytes. O is the
/// opening, A and B are rival first admissions, AC and BD extend them.
/// Lean checks and primary commits are atomic verdicts here. The retained
/// copy may be unavailable but never rolls back. Signatures, signer custody,
/// coordinated restoration of both copies and progress are out of scope.
module retention {
  pure val parent = Map("A" -> "O", "B" -> "O", "AC" -> "A", "BD" -> "B")
  pure val admissions = parent.keys()
  pure def covers(tip: str, earlier: str): bool =
    earlier == "O" or tip == earlier or (tip != "O" and parent.get(tip) == earlier)

  type State = {
    primary: str, kept: str, phase: str, wanted: str,
    frozen: bool, keptFrozen: bool,
    // Observations only, never used to admit work. frozenAt records the
    // first independently saved freeze, even if its reply was lost.
    retained: Set[str], released: Set[str], reply: str, wrote: bool,
    frozenAt: str, event: str,
  }
  var s: State
  action init = s' = {
    primary: "O", kept: "O", phase: "idle", wanted: "O",
    frozen: false, keptFrozen: false,
    retained: Set("O"), released: Set(), reply: "O", wrote: false,
    frozenAt: "", event: "none",
  }
  val quiet = { ...s, reply: "O", wrote: false, event: "none" }
  val aligned = s.kept == s.primary and s.keptFrozen == s.frozen

  /// A retained freeze pins the exact bytes and the primary latch. No
  /// extension, even an authenticated one, may pass as a frozen snapshot.
  val consistent = if (s.keptFrozen) s.frozen and s.primary == s.kept
    else covers(s.primary, s.kept)
  val saved = {
    ...quiet, kept: s.primary, keptFrozen: s.frozen,
    retained: s.retained.union(Set(s.primary)),
    frozenAt: if (s.frozen and s.frozenAt == "") s.primary else s.frozenAt,
  }

  /// A writer must first synchronize the retained copy with the exact head.
  /// The primary commit itself does not make the reply available.
  action commit(h: str): bool = all {
    s.phase == "idle", parent.get(h) == s.primary,
    s' = if (aligned and not(s.frozen))
      { ...quiet, primary: h, wanted: h, phase: "pending", wrote: true }
      else quiet,
  }

  /// A duplicate reads the original committed result, even under a newer tip.
  action retry(h: str): bool = all {
    s.phase == "idle", covers(s.primary, h),
    s' = if (aligned) { ...quiet, wanted: h, phase: "pending" }
      else quiet,
  }

  /// A head read (including recovery) may catch up without a pending reply.
  /// Retain the latest head, never the historical receipt. Then separately
  /// check that the result still belongs to that history.
  action retain(available: bool): bool = all {
    s.phase == "idle" or s.phase == "pending",
    s' = if (available and consistent)
      { ...saved,
        phase: if (s.phase == "pending" and covers(s.primary, s.wanted)) "ready" else "idle" }
      else { ...quiet, phase: "idle" },
  }
  action acknowledge = all {
    s.phase == "ready",
    s' = { ...quiet, phase: "idle", reply: s.wanted, released: s.released.union(Set(s.wanted)) },
  }
  action lose = s' = { ...quiet, phase: "idle" }

  /// After the verified primary freezes, saving the independent marker
  /// can still fail. Neither a successful response nor a close signer is
  /// available in that gap. The coordinator models reservations separately.
  action freeze = all {
    s.phase == "idle", aligned,
    s' = { ...quiet, frozen: true, phase: "freezing", event: "freeze" },
  }
  action saveFreeze(available: bool): bool = all {
    s.phase == "freezing",
    s' = if (available) { ...saved, phase: "frozenReady", event: "saved" }
      else { ...quiet, phase: "idle", event: "offline" },
  }
  action confirmFreeze = all {
    s.phase == "frozenReady",
    s' = { ...quiet, phase: "idle", event: "success" },
  }
  action signClose = all {
    s.phase == "idle",
    s' = { ...quiet, event: if (aligned and s.keptFrozen) "signed" else "refused" },
  }

  /// A fresh supervisor forgets any in-flight response. It may repair a
  /// missing marker from the primary, never the primary from the marker.
  action restart = s' = if (consistent)
    { ...saved, phase: "idle", event: "recovered" }
    else { ...quiet, phase: "idle", event: "refused" }

  /// A restore during a supervised freeze interrupts that operation.
  /// Ordinary committed results can still be overtaken before retention.
  action restore(h: str, latched: bool): bool = s' = {
    ...quiet, primary: h, frozen: latched, event: "restore",
    phase: if (s.phase == "freezing" or s.phase == "frozenReady") "idle" else s.phase,
  }

  action replacePrimary(h: str): bool = restore(h, false)

  action step = any {
    { nondet h = admissions.oneOf() commit(h) },
    { nondet h = admissions.oneOf() retry(h) },
    { nondet h = admissions.union(Set("O")).oneOf()
      nondet latched = Set(true, false).oneOf()
      restore(h, latched) },
    retain(true), retain(false), acknowledge, lose,
    freeze, saveFreeze(true), saveFreeze(false), confirmFreeze, signClose, restart,
  }

  invariant retainedMonotone = s.retained.forall(h => covers(s.kept, h))
  invariant acknowledgedPrefix = s.released.forall(h => covers(s.kept, h))
  invariant exactReply = s.reply != "O" implies s.reply == s.wanted and s.released.contains(s.reply)
  invariant checkedBeforeRelease = s.phase == "ready" implies covers(s.kept, s.wanted)
  invariant currentBeforeWrite = s.wrote implies parent.get(s.primary) == s.kept

  invariant freezeRetained = all {
    s.keptFrozen == (s.frozenAt != ""),
    s.keptFrozen implies s.kept == s.frozenAt and not(s.wrote),
    (s.phase == "frozenReady" or s.event == "success" or s.event == "signed")
      implies aligned and s.keptFrozen,
    s.event == "recovered" implies aligned,
  }

  run freezeFailureTest = init.then(freeze).then(saveFreeze(false))
    .expect(s.frozen and not(s.keptFrozen) and s.event == "offline")
    .then(restart).expect(s.event == "recovered" and s.keptFrozen)

  run freezeRollbackTest = init.then(freeze).then(saveFreeze(true)).then(confirmFreeze)
    .expect(s.event == "success" and s.frozenAt == "O")
    .then(replacePrimary("O")).then(restart)
    .expect(s.event == "refused" and s.keptFrozen and not(s.frozen))

  run closeSignerTest = init.then(commit("A")).then(retain(true)).then(acknowledge)
    .then(freeze).then(saveFreeze(false)).then(signClose).expect(s.event == "refused")
    .then(retain(true)).then(signClose).expect(s.event == "signed" and s.frozenAt == "A")
    .then(restore("O", true)).then(restart).expect(s.event == "refused")
    .then(restore("AC", true)).then(restart).expect(s.event == "refused")
    .then(signClose).expect(s.event == "refused" and s.kept == "A")

  run storageFailureTest = init.then(commit("A")).then(retain(false))
    .expect(s.primary == "A" and s.kept == "O" and s.phase == "idle" and s.released == Set())
    .then(retain(true)).then(retry("A")).then(retain(true)).then(acknowledge)
    .expect(s.reply == "A")

  run historicalRetryTest = init.then(commit("A")).then(retain(true)).then(lose)
    .then(commit("AC")).then(retain(true)).then(acknowledge)
    .then(retry("A")).then(retain(true)).then(acknowledge)
    .expect(s.reply == "A" and s.kept == "AC" and s.released == Set("A", "AC"))

  run rollbackTest = init.then(commit("A")).then(retain(true)).then(acknowledge)
    .then(replacePrimary("O")).then(commit("B")).expect(not(s.wrote))
    .then(replacePrimary("B")).then(retain(true)).expect(s.kept == "A")
    .then(replacePrimary("BD")).then(retain(true)).expect(s.kept == "A")
    .then(replacePrimary("AC")).then(retain(true)).expect(s.kept == "AC")

  run overtakenTest = init.then(commit("A")).then(replacePrimary("AC"))
    .then(retain(true)).then(acknowledge).expect(s.kept == "AC" and s.reply == "A")

  run forkBeforeRetentionTest = init.then(commit("A")).then(replacePrimary("BD"))
    .then(retain(true)).expect(s.kept == "BD" and s.phase == "idle" and s.released == Set())
}
