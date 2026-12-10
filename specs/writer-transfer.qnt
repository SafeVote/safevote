// -*- mode: Bluespec; -*-

/// One Format 2 election, one writable database and one atomic transfer
/// between distinct authenticated logins. A and B denote exact packets.
/// A receipt names the packet and the writer that obtained its signed bytes.
/// Lean verification, authentication and the database lock are abstract.
/// Freeze, the close journal, database rollback and progress are out of scope.
module writerTransfer {
  type Receipt = { writer: str, packet: str }
  type State = {
    owner: str, history: List[Receipt], kept: List[Receipt],
    pending: str, signing: Set[Receipt],
    // Observations only. The handover records the supplied copy and the
    // reservation at the lock boundary, even if signing is still in flight.
    boundary: List[Receipt], carried: str, moved: bool, actor: str,
    requested: str, reply: Set[Receipt], released: Set[Receipt],
  }
  var s: State
  pure val writers = Set("old", "new")
  pure val packets = Set("A", "B")
  pure def receipt(w: str, p: str): Receipt = { writer: w, packet: p }
  pure def rows(h: List[Receipt]): Set[Receipt] = h.indices().map(i => h[i])
  pure def prefix(a: List[Receipt], b: List[Receipt]): bool =
    a.length() <= b.length() and b.slice(0, a.length()) == a

  action init = s' = {
    owner: "old", history: [], kept: [], pending: "", signing: Set(),
    boundary: [], carried: "", moved: false, actor: "",
    requested: "", reply: Set(), released: Set(),
  }
  val quiet = { ...s, moved: false, actor: "", requested: "", reply: Set() }

  /// The current writer must catch up its separate copy before new work.
  action retain(w: str): bool =
    s' = if (w == s.owner) { ...quiet, kept: s.history, actor: w } else quiet
  action reserve(w: str, p: str): bool =
    s' = if (w == s.owner and s.kept == s.history and s.pending == "" and
             not(rows(s.history).exists(r => r.packet == p)))
      { ...quiet, pending: p, actor: w } else quiet

  /// The potentially slow witness runs outside the transaction. A successor
  /// can start the same work before the retired writer's reply arrives.
  action sign(w: str): bool =
    s' = if (w == s.owner and s.pending != "")
      { ...quiet, signing: s.signing.union(Set(receipt(w, s.pending))), actor: w }
      else quiet
  action complete(r: Receipt): bool = {
    val done = { ...quiet, signing: s.signing.exclude(Set(r)) }
    all {
      s.signing.contains(r),
      s' = if (r.writer == s.owner and r.packet == s.pending)
        { ...done, history: s.history.append(r), pending: "", actor: r.writer } else done,
    }
  }

  /// The owner transaction compares the supplied verified copy with the
  /// latest locked history. A pending slot is not yet a history extension.
  action transfer(copy: List[Receipt]): bool =
    s' = if (s.owner == "old" and copy == s.history and copy == s.kept)
      { ...quiet, owner: "new", boundary: copy, carried: s.pending, moved: true }
      else quiet

  /// Original delivery and exact retries read the stored response. Losing
  /// the first delivery simply leaves the committed row without a release.
  action retry(w: str, p: str): bool = {
    val saved = rows(s.history).filter(r => r.packet == p)
    s' = if (w == s.owner and s.kept == s.history and saved != Set())
      { ...quiet, actor: w, requested: p, reply: saved, released: s.released.union(saved) }
      else quiet
  }

  action step = any {
    { nondet w = writers.oneOf()
      nondet p = packets.oneOf()
      any { reserve(w, p), sign(w), retry(w, p), retain(w) } },
    { nondet r = s.signing.oneOf() complete(r) },
    { nondet copy = Set(s.kept, [], [receipt("old","A")], [receipt("old","B")]).oneOf()
      transfer(copy) },
  }

  invariant currentWriterOnly = s.actor == "" or s.actor == s.owner
  invariant exactTransfer = s.moved implies s.boundary == s.history and s.kept == s.history
  invariant earlierWritesFixed = prefix(s.boundary, s.history) and
    s.history.indices().forall(i => s.history[i].writer ==
      (if (s.owner == "old" or i < s.boundary.length()) "old" else "new"))
  invariant pendingSurvives = s.carried != "" implies
    (if (s.boundary.length() == s.history.length()) s.pending == s.carried
     else s.history[s.boundary.length()] == receipt("new", s.carried))
  invariant exactRetry = s.reply != Set() implies s.reply.size() == 1 and
    s.reply == rows(s.history).filter(r => r.packet == s.requested)
  invariant releasedRetained = prefix(s.kept, s.history) and s.released.subseteq(rows(s.kept))

  pure val first = receipt("old", "A")
  pure val resumed = receipt("new", "A")
  pure val second = receipt("new", "B")
  run pendingSignerTest = init.then(reserve("old","A")).then(sign("old"))
    .then(transfer([])).then(reserve("new","B")).expect(s.pending == "A")
    .then(sign("new")).then(complete(first)).expect(s.history == [] and s.pending == "A")
    .then(complete(resumed)).then(retain("new")).then(retry("new","A"))
    .expect(s.reply == Set(resumed))

  run lateSignerTest = init.then(reserve("old","A")).then(sign("old"))
    .then(transfer([])).then(sign("new")).then(complete(resumed))
    .then(complete(first)).expect(s.history == [resumed] and s.actor == "")

  run staleCopyTest = init.then(reserve("old","A")).then(sign("old")).then(complete(first))
    .then(transfer([])).expect(s.owner == "old")
    .then(retain("old")).then(transfer([receipt("old","B")])).expect(s.owner == "old")
    .then(transfer([first])).expect(s.owner == "new")

  run historicalRetryTest = init.then(reserve("old","A")).then(sign("old"))
    .then(complete(first)).then(retain("old")).then(retry("old","A")).expect(s.reply == Set(first))
    .then(transfer([first])).then(retry("old","A")).expect(s.reply == Set())
    .then(reserve("new","B")).then(sign("new")).then(complete(second)).then(retain("new"))
    .then(retry("new","A")).expect(s.reply == Set(first) and s.kept == [first, second])
}
