// -*- mode: Bluespec; -*-

/// One public handle under the reissue policy, with one possible roll
/// amendment from old to new. Packets name distinct complete signed bytes.
/// old1 and old2 use the old credential at revisions one and two, and
/// likewise for new1 and new2. Both amendments have valid office signatures.
/// This models admission, not whether an admitted ballot is counted.
module reissue {
  import recording.* from "./recording"

  pure val amendments = Set("void", "keep")
  pure val ballots = Set("old1", "old2", "new1", "new2")
  pure val packets = amendments.union(ballots)

  /// Lean verdict for a fresh proposal under §§5.4 and 8.4. An amendment
  /// retires the key. Only void-earlier vacates an occupied slot, and it
  /// never resets the number of ballots already admitted for this handle.
  pure def eligible(history: List[str], packet: str): bool = {
    val changed = history.select(x => amendments.contains(x)).length() > 0
    val used = history.select(x => ballots.contains(x)).length()
    val vacant = used == 0 or (used == 1 and history[history.length() - 1] == "void")
    if (amendments.contains(packet)) not(changed)
    else and {
      vacant,
      if (changed) Set("new1", "new2").contains(packet) else Set("old1", "old2").contains(packet),
      if (used == 0) Set("old1", "new1").contains(packet) else Set("old2", "new2").contains(packet),
    }
  }

  /// A cached exact reply precedes both checks. The shared transaction
  /// still compares the original head again after a successful proposal.
  pure def fresh(db: Store, p: str, current: bool): bool =
    current and eligible(db.prefix, p)

  action request(w: int, p: str, current: bool): bool =
    submit(w, p, fresh(s.db, p, current))

  action requestAny(w: int): bool = {
    nondet p = packets.oneOf()
    nondet current = Set(true, false).oneOf()
    request(w, p, current)
  }

  action stepReissue = {
    nondet w = workers.oneOf()
    any {
      requestAny(w), reserve(w), resume(w), witness(w, "matching"),
      witness(w, "lost"), commit(w), deliver(w), lose(w), restart,
    }
  }

  /// Independent enumeration of all permitted prefixes, including an
  /// amendment that wins the race before the original credential votes.
  pure val histories = Set(
    [], ["old1"], ["keep"], ["void"],
    ["keep", "new1"], ["void", "new1"],
    ["old1", "keep"], ["old1", "void"], ["old1", "void", "new2"]
  )
  invariant allowedHistory = histories.contains(s.db.prefix)
  invariant allowedReservations = s.reserved.forall(c => histories.contains(c.prior.append(c.packet)))
  invariant exactAfterChange = s.committed.forall(r => Set(true,false).forall(current =>
    begin(s.db, r.candidate.packet, fresh(s.db, r.candidate.packet, current)) == Sending(r)))
  invariant retiredCannotPropose = s.db.prefix.select(p => amendments.contains(p)).length() == 0 or
    Set("old1", "old2").forall(p => s.db.saved.keys().contains(p) or
      begin(s.db, p, fresh(s.db, p, true)) == Idle)

  run voteAgainTest = init.then(request(1,"old1",true)).then(reserve(1))
    .then(witness(1,"matching")).then(commit(1)).then(lose(1))
    .then(request(2,"old2",true)).expect(s.workers.get(2) == Idle)
    .then(request(2,"void",true)).then(reserve(2)).then(restart)
    .then(resume(1)).then(reserve(1)).then(witness(1,"matching")).then(commit(1)).then(deliver(1))
    .then(request(1,"old2",true)).expect(s.workers.get(1) == Idle)
    .then(request(1,"new1",true)).expect(s.workers.get(1) == Idle)
    .then(request(1,"new2",true)).then(reserve(1))
    .then(request(2,"old1",false)).expect(s.workers.get(2) == Sending(s.db.saved.get("old1")))
    .then(deliver(2)).then(witness(1,"matching")).then(commit(1)).then(deliver(1))
    .expect(s.db.prefix == ["old1","void","new2"])
    .then(request(2,"void",false)).expect(s.workers.get(2) == Sending(s.db.saved.get("void")))

  run amendmentWinsTest = init.then(request(1,"old1",true)).then(request(2,"void",true))
    .then(reserve(2)).then(witness(2,"matching")).then(commit(2))
    .then(reserve(1)).expect(s.workers.get(1) == Idle and s.db.pending == Set())
    .then(request(1,"old1",true)).expect(s.workers.get(1) == Idle)
    .then(request(1,"new1",true)).then(reserve(1)).then(witness(1,"matching")).then(commit(1))
    .expect(s.db.prefix == ["void","new1"])

  run ballotWinsTest = init.then(request(2,"keep",true)).then(request(1,"old1",true))
    .then(reserve(1)).then(reserve(2)).expect(s.workers.get(2) == Idle)
    .then(witness(1,"matching")).then(commit(1))
    .then(request(2,"keep",false)).expect(s.workers.get(2) == Idle)
    .then(request(2,"keep",true)).then(reserve(2)).then(witness(2,"matching")).then(commit(2))
    .then(deliver(2)).then(request(2,"new2",true)).expect(s.workers.get(2) == Idle)
    .expect(s.db.prefix == ["old1","keep"])
}
