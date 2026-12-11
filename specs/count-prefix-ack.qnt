// Model-only protocol for observing recorder progress. One bound election,
// writer, count request and two contests. A and B stand for the exact hashes
// of the signed winners at their respective positions; X is a different
// valid first row. Hash equality abstracts byte identity. The signer retains
// winners before returning them. Its independently held checkpoint is current
// and cannot be rolled back. Each operation reads one consistent recorder
// image. The acknowledgment compares that image with the durable outside
// checkpoint at release. Key crashes and fencing are in count-signer-fence.
module countPrefixAck {
  type Image = EmptyRows | FirstRow | BothRows | Packed | ForkRows | ForkPacked
  type Event = Quiet | Refused | NewWinner | CachedWinner | Appended | Compacted | Observed | Ack
  type State = {
    disk: Image, checkpoint: Image, retained: int, running: bool,
    // The exact retained signature returned for append (1 = A, 2 = B).
    // NewWinner invokes the key; CachedWinner reuses it. Crash loses the reply.
    received: int, event: Event,
    // Ghost upper bound on the recorder versions available for restoration.
    furthest: int,
  }
  var s: State
  action init = s' = {
    disk: EmptyRows, checkpoint: EmptyRows, retained: 0, running: true,
    received: 0, event: Quiet, furthest: 0,
  }

  pure def hashes(image: Image): List[str] = match image {
    | EmptyRows => []
    | FirstRow => ["A"]
    | BothRows => ["A", "B"]
    | Packed => ["A", "B"]
    | ForkRows => ["X", "B"]
    | ForkPacked => ["X", "B"]
  }
  pure def compact(image: Image): bool = image == Packed or image == ForkPacked
  pure def serial(image: Image): int = if (compact(image)) 17 else 16
  pure def rank(image: Image): int = if (compact(image)) 3 else hashes(image).length()
  pure def exact(image: Image): bool = image != ForkRows and image != ForkPacked
  pure def successor(before: Image, after: Image): bool = or {
    before == EmptyRows and after == FirstRow,
    before == FirstRow and after == BothRows,
    before == BothRows and after == Packed,
  }
  val refused = { ...s, received: 0, event: Refused }
  // A signer may replay an already retained winner when the *independently
  // observed* recorder prefix still identifies that slot as next.
  action request(scalar: bool): bool = all {
    s.running,
    val rows = hashes(s.disk).length()
    val current = s.disk == s.checkpoint or (scalar and serial(s.disk) == serial(s.checkpoint))
    s' = if (not(current) or compact(s.disk) or rows >= 2 or rows > s.retained) refused
      else if (rows < s.retained)
        { ...s, received: rows + 1, event: CachedWinner }
      else { ...s, received: rows + 1, retained: s.retained + 1, event: NewWinner },
  }
  action appendRow = all {
    s.running, s.received > 0, s.disk == s.checkpoint,
    s.received == hashes(s.disk).length() + 1,
    val image = if (s.received == 1) FirstRow else BothRows
    s' = { ...s, disk: image, received: 0, event: Appended,
      furthest: if (rank(image) > s.furthest) rank(image) else s.furthest },
  }
  // The completed batch keeps the same ordered rows but clears the partial
  // prefix. This distinct phase must also be independently observed.
  action pack = all {
    s.running, s.disk == BothRows, s.checkpoint == BothRows,
    s' = { ...s, disk: Packed, received: 0, event: Compacted, furthest: 3 },
  }
  // Read the durable recorder image and compare every row against the
  // signer's saved winners. One checkpoint write covers exactly one append
  // or compaction. Re-observing that same checkpoint is idempotent.
  action observe = all {
    s.running,
    s' = if (exact(s.disk) and hashes(s.disk).length() <= s.retained and
              (s.disk == s.checkpoint or successor(s.checkpoint, s.disk)))
      { ...s, checkpoint: s.disk, received: 0, event: Observed }
      else refused,
  }
  action acknowledge(weak: str): bool = all {
    s.running,
    val rows = hashes(s.disk)
    val known = hashes(s.checkpoint)
    val lastOnly = rank(s.disk) == rank(s.checkpoint) and rows.length() > 0 and
      rows[rows.length()-1] == known[known.length()-1]
    val matches = s.disk == s.checkpoint or
      (weak == "last" and lastOnly) or
      (weak == "phase" and rows == known) or
      (weak == "early" and successor(s.checkpoint, s.disk))
    s' = if (rows.length() > 0 and matches) { ...s, received: 0, event: Ack } else refused,
  }

  action crash = all { s.running, s' = { ...s, running: false, received: 0, event: Quiet } }
  // A stopped recorder can recover an earlier snapshot, or a rival first
  // row at the *same* stage and last hash. The outside checkpoint survives.
  action restore(image: Image): bool = all {
    not(s.running), rank(image) <= s.furthest,
    s' = { ...s, disk: image, event: Quiet },
  }
  action restart = all { not(s.running), s' = { ...s, running: true, event: Quiet } }

  action transitions(weak: str): bool = any {
    request(weak == "scalar"), appendRow, pack, observe, acknowledge(weak), crash, restart,
    nondet image = Set(EmptyRows, FirstRow, BothRows, Packed, ForkRows, ForkPacked).oneOf()
    restore(image),
  }
  action step = transitions("normal")
  action stepScalar = transitions("scalar")
  action stepLast = transitions("last")
  action stepNoPhase = transitions("phase")
  action stepEarlyAck = transitions("early")

  invariant observedWinners = exact(s.checkpoint) and hashes(s.checkpoint).length() <= s.retained
  invariant boundedWinners = s.retained >= 0 and s.retained <= 2 and s.received <= s.retained
  invariant exactOnUse = (s.event == NewWinner or s.event == CachedWinner) implies s.disk == s.checkpoint
  invariant ackHashes = s.event == Ack implies hashes(s.disk) == hashes(s.checkpoint)
  invariant ackPhase = s.event == Ack implies compact(s.disk) == compact(s.checkpoint)

  val staleSlotReturned = s.event == CachedWinner and serial(s.disk) == serial(s.checkpoint) and
    hashes(s.disk).length() < hashes(s.checkpoint).length()
  val forkAcknowledged = s.event == Ack and not(exact(s.disk))
  val lostCompaction = s.event == Ack and s.disk == BothRows and s.checkpoint == Packed
  val prematureAppend = s.event == Ack and s.disk == FirstRow and s.checkpoint == EmptyRows
  val prematureCompaction = s.event == Ack and s.disk == Packed and s.checkpoint == BothRows

  run unobservedRetryTest = init.then(request(false)).then(appendRow).then(crash)
    .then(restore(EmptyRows)).then(restart).then(request(false))
    .expect(s.event == CachedWinner and s.received == 1 and s.retained == 1)
    .then(appendRow).then(observe).then(acknowledge("normal")).expect(s.event == Ack)
  run lostAckTest = init.then(request(false)).then(appendRow).then(observe)
    .then(crash).then(restart).then(acknowledge("normal")).expect(s.event == Ack)
    .then(crash).then(restore(EmptyRows)).then(restart).then(request(false))
    .expect(s.event == Refused and s.retained == 1)
  run staleScalarTest = init.then(request(false)).then(appendRow).then(observe)
    .then(crash).then(restore(EmptyRows)).then(restart).then(request(true)).expect(staleSlotReturned)
  run earlyAppendTest = init.then(request(false)).then(appendRow).then(acknowledge("early")).expect(prematureAppend)

  action firstObserved = init.then(request(false)).then(appendRow).then(observe)
  action twoObserved = firstObserved.then(request(false)).then(appendRow).then(observe)
  run observeRetainedAppendTest = init.then(request(false)).then(appendRow).then(crash)
    .then(restart).then(acknowledge("normal")).expect(s.event == Refused)
    .then(observe).then(acknowledge("normal")).expect(s.event == Ack)
  run retryCompactionTest = twoObserved.then(pack).then(crash).then(restore(BothRows)).then(restart)
    .then(pack).then(observe).then(acknowledge("normal"))
    .expect(s.event == Ack and s.checkpoint == Packed and s.retained == 2)
  run compactionTest = twoObserved.then(pack).then(crash).then(restart)
    .then(acknowledge("normal")).expect(s.event == Refused)
    .then(observe).then(acknowledge("normal")).expect(s.event == Ack)
    .then(crash).then(restore(BothRows)).then(restart)
    .then(observe).expect(s.event == Refused)
    .then(acknowledge("normal")).expect(s.event == Refused)
  run forkTest = twoObserved.then(crash).then(restore(ForkRows)).then(restart)
    .then(observe).expect(s.event == Refused)
    .then(acknowledge("normal")).expect(s.event == Refused)
    .then(acknowledge("last")).expect(forkAcknowledged)
  run compactForkTest = twoObserved.then(pack).then(observe).then(crash)
    .then(restore(ForkPacked)).then(restart).then(observe).expect(s.event == Refused)
    .then(acknowledge("normal")).expect(s.event == Refused)
    .then(acknowledge("last")).expect(forkAcknowledged)
  run lostCompactionTest = twoObserved.then(pack).then(observe).then(crash)
    .then(restore(BothRows)).then(restart).then(acknowledge("phase")).expect(lostCompaction)
  run earlyCompactionTest = twoObserved.then(pack).then(acknowledge("early")).expect(prematureCompaction)
}
