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
    // Observations only, never used to admit work.
    retained: Set[str], released: Set[str], reply: str, wrote: bool,
  }
  var s: State
  action init = s' = {
    primary: "O", kept: "O", phase: "idle", wanted: "O",
    retained: Set("O"), released: Set(), reply: "O", wrote: false,
  }
  val quiet = { ...s, reply: "O", wrote: false }

  /// A writer must first synchronize the retained copy with the exact head.
  /// The primary commit itself does not make the reply available.
  action commit(h: str): bool = all {
    s.phase == "idle", parent.get(h) == s.primary,
    s' = if (s.kept == s.primary)
      { ...quiet, primary: h, wanted: h, phase: "pending", wrote: true }
      else quiet,
  }

  /// A duplicate reads the original committed result, even under a newer tip.
  action retry(h: str): bool = all {
    s.phase == "idle", covers(s.primary, h),
    s' = if (s.kept == s.primary) { ...quiet, wanted: h, phase: "pending" }
      else quiet,
  }

  /// A head read (including recovery) may catch up without a pending reply.
  /// Retain the latest head, never the historical receipt. Then separately
  /// check that the result still belongs to that history.
  action retain(available: bool): bool = all {
    s.phase != "ready",
    s' = if (available and covers(s.primary, s.kept))
      { ...quiet, kept: s.primary, retained: s.retained.union(Set(s.primary)),
        phase: if (s.phase == "pending" and covers(s.primary, s.wanted)) "ready" else "idle" }
      else { ...quiet, phase: "idle" },
  }
  action acknowledge = all {
    s.phase == "ready",
    s' = { ...quiet, phase: "idle", reply: s.wanted, released: s.released.union(Set(s.wanted)) },
  }
  action lose = s' = { ...quiet, phase: "idle" }

  /// Between calls the primary may advance or be replaced with any verified
  /// snapshot, including a shorter prefix or a fork of equal or greater size.
  action replacePrimary(h: str): bool = s' = { ...quiet, primary: h }

  action step = any {
    { nondet h = admissions.oneOf() commit(h) },
    { nondet h = admissions.oneOf() retry(h) },
    { nondet h = admissions.union(Set("O")).oneOf() replacePrimary(h) },
    retain(true), retain(false), acknowledge, lose,
  }

  invariant retainedMonotone = s.retained.forall(h => covers(s.kept, h))
  invariant acknowledgedPrefix = s.released.forall(h => covers(s.kept, h))
  invariant exactReply = s.reply != "O" implies s.reply == s.wanted and s.released.contains(s.reply)
  invariant checkedBeforeRelease = s.phase == "ready" implies covers(s.kept, s.wanted)
  invariant currentBeforeWrite = s.wrote implies parent.get(s.primary) == s.kept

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
