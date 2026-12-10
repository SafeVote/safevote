// -*- mode: Bluespec; -*-

/// Admission of encrypted returns by the local SQLite intake.
///
/// Code modelled: `openIntake` in remote/intake.ts (`accept`, `lookup`, `freeze`).
/// A signature and roll check precede the first transaction. In both
/// transactions a stored revision answers before the clock. For a fresh one,
/// each checks the window, clock and size, then the revision. Between the
/// transactions Lean checks the proof. Other requests and the deadline can
/// intervene. A bad proof never enters the second transaction, which alone
/// assigns a slot and stores the envelope with its signed receipt.
///
/// Either transaction or a freeze can observe the deadline. The latch commits
/// even on refusal. From then on nothing new is admitted, whatever the clock reads.
///
/// Durable state is what SQLite holds: `log`, `frozen`, `terminal` and `ended`.
/// Volatile state is the set of requests that are waiting for the verifier. A
/// restart keeps the first and drops the second.
///
/// Not modelled: HTTP framing and limits, the status nonce, the bytes of the
/// exported board, and damage to the database file.
module intakeProtocol {
  import verifier.* from "./verifier"
  import admission.* from "./admission"

  /// Keys on the frozen roll.
  const VOTERS: Set[str]
  /// Keys that sign correctly and are not on the roll.
  const STRANGERS: Set[str]
  /// The largest revision a client submits.
  const MAX_REVISION: int
  /// Names for different signed envelopes at one (voter, revision).
  const BALLOTS: Set[str]
  /// The ballots of which damaged copies also circulate.
  const FLAWED: Set[str]
  /// The voting window is START <= time < STOP. The clock reads 0..HORIZON.
  const START: int
  const STOP: int
  const HORIZON: int
  /// Requests that can be in the verifier at once.
  const CONNECTIONS: Set[int]

  type Job = { conn: int, packet: Packet }

  /// What a step returned to its caller.
  type Outcome =
    | Quiet                 // nothing returned to a voter
    | Verifying             // past the first part, no response yet
    | Receipt(Cast)         // the signed receipt for this row
    | Refused(str)          // an error code, as thrown
    | Latest(Cast)          // lookup: the newest return of this key
    | NoReturn              // lookup: a listed key that has not voted
    | Exported(List[Cast])  // freeze: the rows of the proposed close

  /// `admissions` in slot order. A row and its receipt commit together.
  var log: List[Cast]
  /// `election.frozen`.
  var frozen: bool
  /// `election.terminal`: the close of the board that the first export wrote.
  var terminal: Option[List[Cast]]
  /// `election.ended`: the deadline's latch.
  var ended: bool
  /// The clock the intake reads.
  var now: int
  /// Requests whose Lean check is running.
  var inflight: Set[Job]
  /// What the last step returned.
  var reply: Outcome
  /// History: every receipt returned by `accept`, including to a retry.
  var issued: Set[Cast]
  /// History: this intake has read the clock at STOP or later, in a
  /// transaction of `accept` or in `freeze`. Storage that loses `ended` does
  /// not lose this.
  var deadlineSeen: bool
  /// History: a row was admitted after `deadlineSeen`.
  var admittedLate: bool

  pure val SIGNERS = VOTERS.union(STRANGERS)
  pure val REVISIONS = 1.to(MAX_REVISION)
  pure val PACKETS: Set[Packet] =
    tuples(SIGNERS, REVISIONS, BALLOTS).map(((v, r, b)) =>
      { voter: v, revision: r, ballot: b, flaw: Sound }
    ).union(tuples(SIGNERS, REVISIONS, FLAWED, Set(Unsigned, BadProof)).map(((v, r, b, f)) =>
      { voter: v, revision: r, ballot: b, flaw: f }
    ))

  pure val RULES: Rules = { roll: VOTERS, start: START, stop: STOP }

  /// What the caller of `accept` sees for a verdict.
  pure def replyOf(v: Verdict): Outcome =
    match v {
      | Verify => Verifying
      | Admit(c) => Receipt(c)
      | Again(c) => Receipt(c)
      | Refuse(code) => Refused(code)
    }

  pure def receipts(o: Outcome): Set[Cast] =
    match o {
      | Receipt(c) => Set(c)
      | _ => Set()
    }

  action init = all {
    log' = [],
    frozen' = false,
    terminal' = None,
    ended' = false,
    now' = 0,
    inflight' = Set(),
    reply' = Quiet,
    issued' = Set(),
    deadlineSeen' = false,
    admittedLate' = false,
  }

  /// A request arrives on a free connection and runs the first part.
  action receive(c: int, p: Packet): bool = {
    val verdict = precheck(RULES, log, frozen, ended, now, p)
    val late = precheckReadsClock(RULES, log, p) and now >= STOP
    all {
      inflight.forall(j => j.conn != c),
      inflight' = if (verdict == Verify) inflight.union(Set({ conn: c, packet: p })) else inflight,
      reply' = replyOf(verdict),
      issued' = issued.union(receipts(replyOf(verdict))),
      log' = log,
      frozen' = frozen,
      terminal' = terminal,
      ended' = (ended or late),
      now' = now,
      deadlineSeen' = (deadlineSeen or late),
      admittedLate' = admittedLate,
    }
  }

  /// The verifier answers and the transaction runs. A transaction that reads
  /// the clock at the deadline or later stores the latch and then refuses.
  action commit(job: Job): bool = {
    val verdict = transact(RULES, log, frozen, ended, now, job.packet)
    val late = readsClock(log, job.packet) and now >= STOP
    all {
      inflight.contains(job),
      inflight' = inflight.exclude(Set(job)),
      log' = rowsAfter(log, verdict),
      reply' = replyOf(verdict),
      issued' = issued.union(receipts(replyOf(verdict))),
      admittedLate' = (admittedLate or (deadlineSeen and rowsAfter(log, verdict) != log)),
      ended' = (ended or late),
      deadlineSeen' = (deadlineSeen or late),
      frozen' = frozen,
      terminal' = terminal,
      now' = now,
    }
  }

  /// `lookup`: the newest return of a listed key with its receipt.
  action status(v: str): bool = {
    val newest = stored(log, v, latestRevision(log, v))
    all {
      reply' =
        if (not(VOTERS.contains(v))) Refused("unknown-key")
        else if (newest.length() == 0) NoReturn
        else Latest(newest[0]),
      log' = log,
      frozen' = frozen,
      terminal' = terminal,
      ended' = ended,
      now' = now,
      inflight' = inflight,
      issued' = issued,
      deadlineSeen' = deadlineSeen,
      admittedLate' = admittedLate,
    }
  }

  /// The clock moves forward. The intake does not read it here.
  action tick = all {
    now < HORIZON,
    now' = now + 1,
    reply' = Quiet,
    log' = log,
    frozen' = frozen,
    terminal' = terminal,
    ended' = ended,
    inflight' = inflight,
    issued' = issued,
    deadlineSeen' = deadlineSeen,
    admittedLate' = admittedLate,
  }

  /// `freeze`: refuse before the deadline, else set the flag and the latch and
  /// export the board. The second transaction refuses a board whose close
  /// differs from the stored one. It goes by the clock it reads now: after the
  /// latch a clock that has stepped back still gets `still-open`.
  action freeze = {
    val changed = terminal != None and terminal != Some(log)
    all {
      frozen' = (frozen or now >= STOP),
      ended' = (ended or now >= STOP),
      deadlineSeen' = (deadlineSeen or now >= STOP),
      terminal' = if (now >= STOP and not(changed)) Some(log) else terminal,
      reply' =
        if (now < STOP) Refused("still-open")
        else if (changed) Refused("frozen-board-changed")
        else Exported(log),
      log' = log,
      now' = now,
      inflight' = inflight,
      issued' = issued,
      admittedLate' = admittedLate,
    }
  }

  /// `freeze` stops after its first transaction: the flag and the latch are set
  /// and no board was written. The caller sees a file error, not a protocol code.
  action freezeInterrupted = all {
    now >= STOP,
    frozen' = true,
    ended' = true,
    deadlineSeen' = true,
    reply' = Quiet,
    terminal' = terminal,
    log' = log,
    now' = now,
    inflight' = inflight,
    issued' = issued,
    admittedLate' = admittedLate,
  }

  /// The process stops and starts again on the same database file. Requests in
  /// the verifier get no response.
  action restart = all {
    inflight' = Set(),
    reply' = Quiet,
    log' = log,
    frozen' = frozen,
    terminal' = terminal,
    ended' = ended,
    now' = now,
    issued' = issued,
    deadlineSeen' = deadlineSeen,
    admittedLate' = admittedLate,
  }

  /// Fault: the clock steps back.
  action clockBack = all {
    now > 0,
    now' = now - 1,
    reply' = Quiet,
    log' = log,
    frozen' = frozen,
    terminal' = terminal,
    ended' = ended,
    inflight' = inflight,
    issued' = issued,
    deadlineSeen' = deadlineSeen,
    admittedLate' = admittedLate,
  }

  /// Fault: the database file is replaced by an earlier copy of itself, taken
  /// when it held `keep` rows and was not frozen. The latch was not set then:
  /// rows were admitted after the copy was taken.
  action storageRollback(keep: int): bool = all {
    keep < log.length(),
    log' = log.slice(0, keep),
    frozen' = false,
    terminal' = None,
    ended' = false,
    inflight' = Set(),
    reply' = Quiet,
    now' = now,
    issued' = issued,
    deadlineSeen' = deadlineSeen,
    admittedLate' = admittedLate,
  }

  action receiveAny = {
    nondet c = CONNECTIONS.oneOf()
    nondet p = PACKETS.oneOf()
    receive(c, p)
  }
  action commitAny = {
    nondet job = inflight.oneOf()
    commit(job)
  }
  action statusAny = {
    nondet v = SIGNERS.oneOf()
    status(v)
  }
  action rollbackAny = {
    nondet keep = 0.to(MAX_REVISION * VOTERS.size()).oneOf()
    storageRollback(keep)
  }

  /// An arrival at the next revision of a listed key.
  action receiveNext = {
    nondet c = CONNECTIONS.oneOf()
    nondet p = PACKETS.filter(q => and {
      q.flaw == Sound,
      VOTERS.contains(q.voter),
      q.revision == latestRevision(log, q.voter) + 1,
    }).oneOf()
    receive(c, p)
  }
  /// An arrival at a revision that is already admitted: a retry or a rival.
  action receiveSeen = {
    nondet c = CONNECTIONS.oneOf()
    nondet p = PACKETS.filter(q => stored(log, q.voter, q.revision).length() > 0).oneOf()
    receive(c, p)
  }
  action freezeDue = all { now >= STOP, freeze }

  /// The state after `init` and one `tick`, when START is 1: the window is open.
  action initAtOpening = all {
    log' = [],
    frozen' = false,
    terminal' = None,
    ended' = false,
    now' = START,
    inflight' = Set(),
    reply' = Quiet,
    issued' = Set(),
    deadlineSeen' = false,
    admittedLate' = false,
  }

  /// Intact storage and a clock that does not go back.
  action step = any {
    receiveAny,
    commitAny,
    statusAny,
    tick,
    freeze,
    freezeInterrupted,
    restart,
  }

  /// The same with a clock that can step back. Every invariant holds here too.
  action stepSkew = any {
    step,
    clockBack,
  }

  /// The transitions of `stepSkew` and no others, listed so that a random walk
  /// draws admissions, retries and rivals more often than `stepSkew` does. The
  /// model-based test replays walks of this relation against the code.
  action explore = any {
    receiveNext, receiveNext, receiveNext, receiveNext, receiveNext,
    receiveSeen, receiveSeen, receiveSeen,
    receiveAny, receiveAny,
    commitAny, commitAny, commitAny, commitAny, commitAny, commitAny,
    statusAny,
    tick, tick,
    freezeDue, freeze,
    freezeInterrupted,
    restart,
    clockBack,
  }

  /// The same with storage that can lose its newest rows.
  action stepRollback = any {
    step,
    rollbackAny,
  }

  // ---------------------------------------------------------------------------
  // Properties. Those declared `invariant` hold under `step` and `stepSkew`.

  val board = replay(log, VOTERS, START, STOP)

  /// Slots are contiguous from 0.
  invariant slotsContiguous = log.indices().forall(i => log[i].slot == i)

  /// For each voter the admitted revisions, in slot order, are exactly 1..m.
  invariant revisionsInOrder = VOTERS.forall(v => {
    val mine = log.select(c => c.voter == v)
    mine.indices().forall(i => mine[i].revision == i + 1)
  })

  /// Only listed keys have rows.
  invariant onlyTheRoll = log.indices().forall(i => VOTERS.contains(log[i].voter))

  /// The verifier accepts the admitted rows as they stand, and the ballot it
  /// counts for each voter is that voter's highest admitted revision.
  invariant verifierAccepts = and {
    board.error == "",
    board.count == log.length(),
    VOTERS.forall(v => {
      val m = latestRevision(log, v)
      if (m == 0) not(board.effective.keys().contains(v))
      else board.effective.keys().contains(v) and stored(log, v, m) == [board.effective.get(v)]
    }),
  }

  /// An exact retry of an admitted return gets the stored receipt from either
  /// part of `accept`, at any time and after freeze, and adds no row.
  invariant retryReturnsTheReceipt = log.indices().forall(i => and {
    precheck(RULES, log, frozen, ended, now, packetOf(log[i])) == Again(log[i]),
    transact(RULES, log, frozen, ended, now, packetOf(log[i])) == Again(log[i]),
  })

  /// A different envelope at an admitted revision is refused by either part and
  /// adds no row.
  invariant usedRevisionRefused = log.indices().forall(i =>
    PACKETS.filter(p => and {
      p.voter == log[i].voter,
      p.revision == log[i].revision,
      p != packetOf(log[i]),
      p.flaw != Unsigned,
    }).forall(p => and {
      precheck(RULES, log, frozen, ended, now, p) == Refuse("revision-conflict"),
      p.flaw == BadProof or transact(RULES, log, frozen, ended, now, p) == Refuse("revision-conflict"),
    })
  )

  /// Every admission time is inside the window and times do not go back.
  invariant insideTheWindow = log.indices().forall(i => and {
    START <= log[i].time,
    log[i].time < STOP,
    i == 0 or log[i - 1].time <= log[i].time,
  })

  /// Nothing is admitted after freeze: the exported board is the log.
  invariant frozenBoardFixed = and {
    terminal != None implies frozen,
    terminal != None implies terminal == Some(log),
    reply != Refused("frozen-board-changed"),
  }

  /// A receipt exists only for an admitted slot, and it is that row. This also
  /// says that a restart changes no issued receipt, because `issued` survives
  /// restarts and the property is checked in the states after one.
  invariant receiptOnlyForAdmittedSlot = issued.forall(r =>
    r.slot < log.length() and log[r.slot] == r
  )

  /// Every admitted row had its receipt issued: the two commit together.
  invariant everyRowHasItsReceipt = log.indices().forall(i => issued.contains(log[i]))

  /// The verifier classes every issued receipt as counted or superseded.
  invariant receiptsVerify = issued.forall(r =>
    Set("counted", "superseded").contains(receiptStatus(log, board, r))
  )

  /// A status lookup reports only an admitted row.
  invariant statusIsAdmitted = match reply {
    | Latest(c) => c.slot < log.length() and log[c.slot] == c and c.revision == latestRevision(log, c.voter)
    | _ => true
  }

  /// Once this intake has read the clock at the deadline it admits nothing,
  /// whatever the clock reads later and after any restart.
  invariant nothingAfterTheDeadline = not(admittedLate)

  /// Reached under `stepRollback`: a receipt whose slot is beyond the record, or
  /// whose slot now holds a different return.
  observation receiptOutsideRecord = issued.exists(r => r.slot >= log.length())
  observation receiptSlotConflict = issued.exists(r => r.slot < log.length() and log[r.slot] != r)
}

/// The instance used for simulation, scenario tests and the model-based test.
module intake {
  import verifier.* from "./verifier"
  import admission.* from "./admission"
  import intakeProtocol(
    VOTERS = Set("alice", "bob"),
    STRANGERS = Set("mallory"),
    MAX_REVISION = 3,
    BALLOTS = Set("x", "y"),
    FLAWED = Set("x"),
    START = 1,
    STOP = 3,
    HORIZON = 4,
    CONNECTIONS = Set(1, 2)
  ).*

  pure def sound(v: str, r: int, b: str): Packet = { voter: v, revision: r, ballot: b, flaw: Sound }
  pure def row(s: int, t: int, v: str, r: int, b: str): Cast =
    { slot: s, time: t, voter: v, revision: r, ballot: b }
  pure def job(c: int, p: Packet): Job = { conn: c, packet: p }
  pure val a1 = sound("alice", 1, "x")
  pure val a2 = sound("alice", 2, "x")
  pure val a2rival = sound("alice", 2, "y")
  pure val b1 = sound("bob", 1, "y")

  /// Admit one return in the window, then replace it.
  run replaceTest = init.then(tick)
    .then(receive(1, a1)).expect(reply == Verifying)
    .then(commit(job(1, a1))).expect(reply == Receipt(row(0, 1, "alice", 1, "x")))
    .then(receive(1, a2)).then(commit(job(1, a2)))
    .expect(reply == Receipt(row(1, 1, "alice", 2, "x")))
    .expect(board.effective.get("alice").revision == 2)
    .expect(receiptStatus(log, board, row(0, 1, "alice", 1, "x")) == "superseded")
    .expect(receiptStatus(log, board, row(1, 1, "alice", 2, "x")) == "counted")

  /// A lost response: the same envelope again gets the same receipt, before and
  /// after a restart, after the deadline and after freeze. No second row.
  run lostResponseTest = init.then(tick)
    .then(receive(1, a1)).then(commit(job(1, a1)))
    .then(receive(2, a1)).expect(reply == Receipt(row(0, 1, "alice", 1, "x")))
    .then(restart)
    .then(receive(1, a1)).expect(reply == Receipt(row(0, 1, "alice", 1, "x")))
    .then(tick).then(tick).then(freeze).expect(reply == Exported([row(0, 1, "alice", 1, "x")]))
    .then(receive(1, a1)).expect(reply == Receipt(row(0, 1, "alice", 1, "x")))
    .expect(log.length() == 1)

  /// Duplicate delivery: two copies in the verifier at once give one row and the
  /// same receipt twice.
  run duplicateDeliveryTest = init.then(tick)
    .then(receive(1, a1)).then(receive(2, a1)).expect(inflight.size() == 2)
    .then(commit(job(2, a1))).expect(reply == Receipt(row(0, 1, "alice", 1, "x")))
    .then(commit(job(1, a1))).expect(reply == Receipt(row(0, 1, "alice", 1, "x")))
    .expect(log.length() == 1)

  /// Two different envelopes race for revision 2. One wins and the other is
  /// refused by the transaction, though both passed the first part.
  run rivalRevisionTest = init.then(tick)
    .then(receive(1, a1)).then(commit(job(1, a1)))
    .then(receive(1, a2)).then(receive(2, a2rival))
    .then(commit(job(2, a2rival))).expect(reply == Receipt(row(1, 1, "alice", 2, "y")))
    .then(commit(job(1, a2))).expect(reply == Refused("revision-conflict"))
    .then(receive(1, a2)).expect(reply == Refused("revision-conflict"))
    .expect(log.length() == 2)

  /// A skipped revision and a repeated one are refused before the verifier runs.
  run revisionGapTest = init.then(tick)
    .then(receive(1, a2)).expect(reply == Refused("revision-conflict"))
    .then(receive(1, a1)).then(commit(job(1, a1)))
    .then(receive(1, sound("alice", 3, "x"))).expect(reply == Refused("revision-conflict"))
    .then(receive(1, sound("alice", 1, "y"))).expect(reply == Refused("revision-conflict"))

  /// An envelope still in the verifier at the cutoff misses the window.
  run cutoffTest = init.then(tick)
    .then(receive(1, a1))
    .then(tick).then(tick).expect(now == STOP)
    .then(commit(job(1, a1))).expect(reply == Refused("outside-window"))
    .expect(log.length() == 0)

  /// Before the window opens and after freeze nothing new is admitted.
  run windowTest = init
    .then(receive(1, a1)).expect(reply == Refused("outside-window") and inflight == Set())
    .then(freeze).expect(reply == Refused("still-open"))
    .then(tick).then(receive(1, a1)).then(commit(job(1, a1)))
    .then(tick).then(tick)
    .then(receive(1, b1)).expect(reply == Refused("outside-window") and inflight == Set())
    .then(freeze).then(freeze).expect(reply == Exported([row(0, 1, "alice", 1, "x")]))
    .then(receive(1, b1)).expect(reply == Refused("outside-window") and inflight == Set())

  /// A restart drops the request in the verifier and keeps every row.
  run restartTest = init.then(tick)
    .then(receive(1, a1)).then(commit(job(1, a1)))
    .then(receive(1, b1)).then(restart)
    .expect(inflight == Set() and log == [row(0, 1, "alice", 1, "x")])
    .then(commit(job(1, b1)).fail())

  /// An interrupted export leaves the flag set. The next export writes the board.
  run interruptedFreezeTest = init.then(tick)
    .then(receive(1, a1)).then(commit(job(1, a1)))
    .then(tick).then(tick).then(freezeInterrupted)
    .expect(frozen and terminal == None)
    .then(freeze).expect(reply == Exported([row(0, 1, "alice", 1, "x")]))

  /// Rejections in the order the code makes them.
  run rejectionOrderTest = init.then(tick)
    .then(receive(1, { voter: "mallory", revision: 1, ballot: "x", flaw: Unsigned }))
    .expect(reply == Refused("invalid-voter-signature"))
    .then(receive(1, sound("mallory", 1, "x"))).expect(reply == Refused("unknown-key"))
    .then(receive(1, { voter: "alice", revision: 2, ballot: "x", flaw: Unsigned }))
    .expect(reply == Refused("invalid-voter-signature"))
    .then(receive(1, { voter: "alice", revision: 2, ballot: "x", flaw: BadProof }))
    .expect(reply == Refused("revision-conflict"))
    .then(receive(1, { voter: "alice", revision: 1, ballot: "x", flaw: BadProof }))
    .expect(reply == Verifying)
    .then(commit(job(1, { voter: "alice", revision: 1, ballot: "x", flaw: BadProof })))
    .expect(reply == Refused("invalid-contest-proof"))
    .then(status("mallory")).expect(reply == Refused("unknown-key"))
    .then(status("alice")).expect(reply == NoReturn)

  /// A backward clock beats a fresh revision gap in either transaction.
  run clockBehindLastAdmissionTest = init.then(tick).then(tick)
    .then(receive(1, a1)).then(commit(job(1, a1)))
    .then(receive(1, b1)).expect(reply == Verifying)
    .then(clockBack)
    .then(receive(2, sound("bob", 2, "x"))).expect(reply == Refused("invalid-clock-or-size"))
    .then(commit(job(1, b1))).expect(reply == Refused("invalid-clock-or-size"))

  /// Verifier failure does not read the clock again. A stored revision is also
  /// answered without a clock read. A fresh request latches even with two flaws.
  run precheckLatchTest = init.then(tick)
    .then(receive(1, a1)).then(commit(job(1, a1)))
    .then(receive(1, { ...b1, flaw: BadProof })).expect(reply == Verifying)
    .then(tick).then(tick)
    .then(commit(job(1, { ...b1, flaw: BadProof })))
    .expect(reply == Refused("invalid-contest-proof") and not(ended))
    .then(receive(1, a1)).expect(reply == Receipt(row(0, 1, "alice", 1, "x")) and not(ended))
    .then(receive(1, { ...a1, flaw: BadProof })).expect(reply == Refused("revision-conflict") and not(ended))
    .then(receive(1, { ...b1, revision: 2, flaw: BadProof }))
    .expect(reply == Refused("outside-window") and ended and inflight == Set())
    .then(clockBack).then(restart)
    .then(receive(1, b1)).expect(reply == Refused("outside-window") and log.length() == 1)

  /// The deadline is a latch. A request reads the clock at the deadline. The
  /// clock then steps back into the window and nothing is admitted, before a
  /// restart or after one. An admitted return still gets its receipt, and
  /// `freeze` goes by the clock it reads.
  run deadlineLatchTest = init.then(tick)
    .then(receive(1, a1)).then(commit(job(1, a1)))
    .then(receive(1, b1))
    .then(tick).then(tick).expect(now == STOP and not(ended))
    .then(commit(job(1, b1))).expect(reply == Refused("outside-window") and ended)
    .then(clockBack).expect(now < STOP)
    .then(receive(1, b1)).expect(reply == Refused("outside-window") and inflight == Set())
    .then(restart).expect(ended)
    .then(receive(1, b1)).expect(reply == Refused("outside-window") and inflight == Set())
    .then(receive(1, a1)).expect(reply == Receipt(row(0, 1, "alice", 1, "x")))
    .then(freeze).expect(reply == Refused("still-open"))
    .expect(log.length() == 1 and nothingAfterTheDeadline)

  /// The latch is set by a read. The clock passes the deadline and steps back
  /// before any request or `freeze` reads it. The intake has seen nothing of
  /// the deadline, and it admits.
  run unreadDeadlineTest = init.then(tick)
    .then(receive(1, a1)).then(commit(job(1, a1)))
    .then(tick).then(tick).expect(now == STOP)
    .then(clockBack)
    .then(receive(1, b1)).then(commit(job(1, b1)))
    .expect(reply == Receipt(row(1, 2, "bob", 1, "y")))
    .expect(not(ended) and nothingAfterTheDeadline)

  /// Expected violation. Storage loses its newest row. The receipt first names a
  /// slot beyond the record and then a slot that holds another return.
  run storageRollbackTest = init.then(tick)
    .then(receive(1, a1)).then(commit(job(1, a1)))
    .then(storageRollback(0))
    .expect(receiptStatus(log, board, row(0, 1, "alice", 1, "x")) == "outside-close")
    .expect(not(receiptOnlyForAdmittedSlot))
    .then(receive(1, b1)).then(commit(job(1, b1)))
    .expect(receiptStatus(log, board, row(0, 1, "alice", 1, "x")) == "slot-conflict")
}

/// A smaller instance whose reachable states are enumerated.
module intakeSmall {
  import intakeProtocol(
    VOTERS = Set("alice", "bob"),
    STRANGERS = Set(),
    MAX_REVISION = 2,
    BALLOTS = Set("x", "y"),
    FLAWED = Set(),
    START = 1,
    STOP = 3,
    HORIZON = 3,
    CONNECTIONS = Set(1, 2)
  ).*
}
