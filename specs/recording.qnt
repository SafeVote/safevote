// -*- mode: Bluespec; -*-

/// One synthetic election in remote/format2/store.ts, with two workers.
/// A and Again are different valid signatures on statement A. B signs another
/// statement. Bad claims A's ID but fails verification against the first body.
/// An authenticated statement can be admitted once under either encoding.
/// A prefix lists the exact packets appended since the trusted initial head.
/// Worker numbers distinguish two good signatures on the same checkpoint.
/// Lean's checks are abstract verdicts. Storage transactions are atomic and
/// durable. This model covers crashes and lost replies, not storage rollback,
/// cryptography, packet parsing, progress or an external signer equivocating.
module recording {
  type Candidate = { prior: List[str], packet: str }
  type Receipt = { candidate: Candidate, signature: int }
  type Job = Idle | Proposed(Candidate) | Reserved(Candidate) | Verified(Receipt) | Sending(Receipt)
  type Store = { prefix: List[str], pending: Set[Candidate], saved: str -> Receipt }
  type State = {
    db: Store,
    workers: int -> Job,
    // Observations, never consulted to decide a transition.
    reserved: Set[Candidate], signed: Set[Candidate],
    checked: Set[Receipt], committed: Set[Receipt], released: Set[Receipt],
  }
  var s: State
  pure val workers = Set(1, 2)
  pure val idle = workers.mapBy(_ => Idle)
  action init = s' = {
    db: { prefix: [], pending: Set(), saved: Map() }, workers: idle,
    reserved: Set(), signed: Set(), checked: Set(), committed: Set(), released: Set(),
  }

  /// The native verifier authenticates a different encoding against the original
  /// admission. The same tracker with invalid evidence cannot reach its receipt.
  pure def rowId(p: str): str = if (p == "Again" or p == "Bad") "A" else p
  pure def saved(db: Store, p: str): bool =
    p != "Bad" and db.saved.keys().contains(rowId(p))

  /// The stored receipt still names the exact originally admitted packet.
  pure def begin(db: Store, p: str, current: bool): Job =
    if (saved(db, p)) Sending(db.saved.get(rowId(p)))
    else if (not(current) or p == "Bad") Idle
    else Proposed({ prior: db.prefix, packet: p })

  action submit(w: int, p: str, current: bool): bool = all {
    s.workers.get(w) == Idle,
    s' = { ...s, workers: s.workers.set(w, begin(s.db, p, current)) },
  }

  action receive(w: int, p: str): bool = submit(w, p, true)

  /// Recovery reads the durable pending row and retries those same bytes.
  action resume(w: int): bool = {
    nondet c = s.db.pending.oneOf()
    submit(w, c.packet, c.prior == s.db.prefix)
  }

  /// Another worker may have committed or reserved during proposal.
  action reserve(w: int): bool = match s.workers.get(w) {
    | Proposed(c) => {
      val db = s.db
      val cached = saved(db, c.packet)
      val claim = not(cached) and c.prior == db.prefix and
        (db.pending == Set() or db.pending == Set(c))
      val job = if (cached) Sending(db.saved.get(rowId(c.packet))) else if (claim) Reserved(c) else Idle
      s' = { ...s, workers: s.workers.set(w, job),
        db: if (claim) { ...db, pending: Set(c) } else db,
        reserved: if (claim) s.reserved.union(Set(c)) else s.reserved }
    }
    | _ => all { false, s' = s }
  }

  /// A damaged signature or a note for different text fails check-recording.
  /// A lost answer can leave a genuine witness signature outside the service.
  action witness(w: int, answer: str): bool = match s.workers.get(w) {
    | Reserved(c) => {
      val r = { candidate: c, signature: w }
      val ok = answer == "matching"
      s' = { ...s, signed: s.signed.union(Set(c)),
        workers: s.workers.set(w, if (ok) Verified(r) else Idle),
        checked: if (ok) s.checked.union(Set(r)) else s.checked }
    }
    | _ => all { false, s' = s }
  }

  /// The first commit wins. Even an identical worker with another valid
  /// signature must return the durable response, not its own signed copy.
  action commit(w: int): bool = match s.workers.get(w) {
    | Verified(r) => {
      val c = r.candidate
      val db = s.db
      val cached = saved(db, c.packet)
      val install = not(cached) and db.pending == Set(c) and db.prefix == c.prior
      val job = if (cached) Sending(db.saved.get(rowId(c.packet))) else if (install) Sending(r) else Idle
      s' = { ...s, workers: s.workers.set(w, job),
        db: if (install) { prefix: db.prefix.append(c.packet), pending: Set(),
          saved: db.saved.put(rowId(c.packet), r) } else db,
        committed: if (install) s.committed.union(Set(r)) else s.committed }
    }
    | _ => all { false, s' = s }
  }

  action deliver(w: int): bool = match s.workers.get(w) {
    | Sending(r) => s' = { ...s, workers: s.workers.set(w, Idle),
        released: s.released.union(Set(r)) }
    | _ => all { false, s' = s }
  }
  action lose(w: int): bool = s' = { ...s, workers: s.workers.set(w, Idle) }
  action restart = s' = { ...s, workers: idle }

  action step = {
    nondet w = workers.oneOf()
    nondet p = Set("A", "Again", "B", "Bad").oneOf()
    nondet a = Set("matching", "bad-signature", "other-text", "lost").oneOf()
    any {
      receive(w, p), submit(w, p, false), resume(w), reserve(w),
      witness(w, a), commit(w), deliver(w), lose(w), restart,
    }
  }

  invariant pendingIsCurrent = s.db.pending.size() <= 1 and s.db.pending.forall(c =>
    c.prior == s.db.prefix and c.packet != "Bad" and not(saved(s.db, c.packet)))
  invariant durableReservation = s.reserved.forall(c =>
    s.db.pending.contains(c) or s.committed.exists(r => r.candidate == c))
  invariant reservedBeforeWitness = s.signed.subseteq(s.reserved)
  invariant noRivalSigned = s.signed.forall(c => s.signed.forall(d =>
    c.prior != d.prior or c.packet == d.packet))
  invariant verifiedBeforeRelease = s.released.subseteq(s.committed) and
    s.committed.subseteq(s.checked) and s.checked.forall(r => s.signed.contains(r.candidate))
  invariant stableRetry = s.committed.forall(r => and {
    begin(s.db, r.candidate.packet, true) == Sending(r),
    begin(s.db, r.candidate.packet, false) == Sending(r),
    rowId(r.candidate.packet) == "A" implies Set("A", "Again").forall(p =>
      begin(s.db, p, false) == Sending(r) and begin(s.db, p, true) == Sending(r)),
    begin(s.db, "Bad", true) == Idle,
  })
  invariant witnessedPrefix = s.db.prefix.length() == s.db.saved.keys().size() and
    s.db.prefix.indices().forall(i => {
      val p = s.db.prefix[i]
      and { p != "Bad", saved(s.db, p),
        s.committed.contains(s.db.saved.get(rowId(p))),
        s.db.saved.get(rowId(p)).candidate == { prior: s.db.prefix.slice(0, i), packet: p } }
    })

  pure val first = { prior: [], packet: "A" }
  pure val receipt = { candidate: first, signature: 1 }
  run staleAndRivalTest = init.then(receive(1,"A")).then(receive(2,"B"))
    .then(reserve(1)).then(reserve(2)).expect(s.workers.get(2) == Idle)
    .then(receive(2,"B")).then(witness(1,"matching")).then(commit(1))
    .then(reserve(2)).expect(s.db.pending == Set() and s.signed == Set(first))

  run crashTest = init.then(receive(1,"A")).then(reserve(1)).then(restart)
    .then(receive(2,"B")).then(reserve(2)).expect(s.db.pending == Set(first))
    .then(resume(1)).then(reserve(1)).then(witness(1,"lost")).then(restart)
    .then(receive(1,"A")).then(reserve(1)).then(witness(1,"matching"))
    .then(commit(1)).then(lose(1)).expect(s.released == Set())
    .then(restart).then(submit(2,"A",false)).then(deliver(2))
    .expect(s.released == Set(receipt) and s.db.prefix == ["A"])

  run concurrentRetryTest = init.then(receive(1,"A")).then(receive(2,"A"))
    .then(reserve(1)).then(reserve(2)).then(witness(1,"matching")).then(witness(2,"matching"))
    .then(commit(1)).then(commit(2)).then(deliver(2)).then(deliver(1))
    .expect(s.released == Set(receipt) and s.checked.size() == 2)

  /// A pending alias cannot take the first worker's slot. A reservation that
  /// races a commit can only return that commit's original body and note.
  run resignedRaceTest = init.then(receive(1,"Again")).then(receive(2,"A"))
    .then(reserve(1)).then(reserve(2)).expect(s.workers.get(2) == Idle)
    .then(receive(2,"A")).then(witness(1,"matching")).then(commit(1))
    .then(reserve(2)).expect(s.workers.get(2) == s.workers.get(1))
    .expect(s.db.prefix == ["Again"] and s.db.saved.get("A").candidate.packet == "Again")

  run resignedRetryTest = init.then(receive(1,"A")).then(reserve(1))
    .then(witness(1,"matching")).then(commit(1)).then(lose(1)).then(restart)
    .then(submit(2,"Bad",false)).expect(s.workers.get(2) == Idle)
    .then(submit(2,"Again",false)).expect(s.workers.get(2) == Sending(receipt))
    .then(deliver(2)).expect(s.released == Set(receipt) and s.db.prefix == ["A"])

  /// Only the worker that just installed a verified response can seed a
  /// schedule check from it. Model a single transition, without persisting
  /// any cache. A candidate fixes the head. A receipt also fixes the note.
  pure def mayReuse(before: State, after: State, w: int, row: Receipt): bool =
    match before.workers.get(w) {
      | Verified(r) => and {
          after.committed.exclude(before.committed).contains(r),
          after.workers.get(w) == Sending(r),
          r == row,
        }
      | _ => false
    }

  pure val otherNote = { candidate: first, signature: 2 }
  // Capture the pre-state by argument. All three paths return the winner.
  action checkReuse(before: State, w: int, hit: bool): bool = {
    (if (before.workers.get(w) == Idle) receive(w,"A") else commit(w)).expect(and {
      s.db.saved.get("A") == receipt,
      s.workers.get(w) == Sending(receipt),
      mayReuse(before, s, w, s.db.saved.get("A")) == hit,
      not(mayReuse(before, s, w, otherNote)),
    })
  }

  run exactNoteReuseTest = init.then(receive(1,"A")).then(receive(2,"A"))
    .then(reserve(1)).then(reserve(2)).then(witness(1,"matching")).then(witness(2,"matching"))
    .expect(s.checked == Set(receipt, otherNote))
    .then(checkReuse(s,1,true)).then(checkReuse(s,2,false))
    .then(restart).then(checkReuse(s,1,false))

  run invalidTest = init.then(receive(1,"Bad")).expect(s.workers == idle)
    .then(submit(1,"A",false)).expect(s.workers == idle)
    .then(receive(1,"A")).then(reserve(1)).then(witness(1,"bad-signature"))
    .then(receive(2,"A")).then(reserve(2)).then(witness(2,"other-text"))
    .expect(s.db.pending == Set(first) and s.db.prefix == [] and s.checked == Set())
}
