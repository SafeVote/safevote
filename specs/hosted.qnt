// -*- mode: Bluespec; -*-

/// The hosted intake: a reservation in PostgreSQL, an independent archive, and a
/// worker that signs, archives, reads back and only then releases a receipt.
///
/// Code modelled: `submit`, `openHostedBox().lookup`, `retainNext`, `freeze`,
/// `recoverBoard` and `reconstruct` in deploy/postgres/intake.ts, with
/// `sv_box.reserve`, `latest`, `next_packet`, `confirm` and `freeze` in
/// deploy/postgres/001_intake.sql. The writer gate of deploy/postgres/recovery.ts
/// is absent here, as in a deployment without an authority. handoff.qnt adds it.
///
/// A first locked read can answer a retry, latch the deadline or refuse
/// before Lean. After verification a second locked read reserves against the
/// current state. `submit` models no intervening action. `stepInterleaved`
/// also lets one verifier wait across other submissions, workers, clock
/// changes and freeze. Workers can stop between any two archive calls.
///
/// Both reads and `freeze` store `ended` when they observe the deadline.
/// They return that refusal as a value, so the latch commits.
///
/// Durable state is the primary database (`rows`, `evidence`, `frozen`,
/// `ended`) and the archive. What a worker holds is volatile.
///
/// Not modelled: database roles, the status nonce, object versions (an object
/// is identified by its bytes), and the row limit of one worker batch.
module hostedProtocol {
  import verifier.* from "./verifier"
  import admission.* from "./admission"

  const VOTERS: Set[str]
  const STRANGERS: Set[str]
  const MAX_REVISION: int
  const BALLOTS: Set[str]
  const FLAWED: Set[str]
  const START: int
  const STOP: int
  const HORIZON: int
  /// Archive workers that can run at once.
  const WORKERS: Set[str]
  /// Receipt signatures that can be made in one run. Each has a fresh PSS salt.
  const MAX_SIGNATURES: int

  /// A signed receipt: the row's slot, time and tracker, and the salt of one
  /// signature. Two signatures over the same row are different bytes.
  type Ticket = { row: Cast, salt: int }

  /// What a worker holds between the calls of `retainNext`.
  type Stage =
    | Idle
    | Fetched(Cast)                           // `next_packet` gave this row and Lean accepted it again
    | Missing(Cast)                           // `archive.read` found no object
    | Created(Cast)                           // `archive.createOnce` returned
    | Retained({ row: Cast, object: Ticket })  // the object read back from the archive

  type Outcome =
    | Quiet
    | Verifying                 // precheck passed, nothing reserved yet
    | Pending                   // reserved, no receipt yet
    | Accepted(Ticket)          // `submit`: the receipt of a retained row
    | Refused(str)
    | Latest(Ticket)            // `lookup`: the newest return of this key, retained
    | NoReturn
    | Exported(List[Ticket])    // `freeze`: the board
    | Recovered(List[Ticket])   // `recoverBoard`: the board rebuilt from the archive

  type Built = Whole(List[Ticket]) | Failed(str)

  /// `sv_box.admission` in slot order. A reservation fixes slot, time and revision.
  var rows: List[Cast]
  /// `sv_box.evidence`: the receipt of each retained slot. Its length is `poll.retained`.
  var evidence: List[Ticket]
  /// `poll.frozen`.
  var frozen: bool
  /// `poll.ended`: the deadline's latch.
  var ended: bool
  /// The archive: the object first created under each slot key.
  var archive: int -> Ticket
  /// Signatures made so far.
  var signed: int
  /// What each worker holds.
  var stage: str -> Stage
  /// A verifier that can finish after another request.
  var checking: Option[Packet]
  /// The database clock.
  var now: int
  /// What the last step returned.
  var reply: Outcome
  /// History: every receipt returned to a voter by `submit` or `lookup`.
  var released: Set[Ticket]
  /// The first exported board, as the operator keeps its summary apart from the database.
  var checkpoint: Option[List[Ticket]]
  /// History: this database has read the clock at STOP or later, in
  /// `sv_box.reserve` or in `sv_box.freeze`. A primary that loses `ended` does
  /// not lose this.
  var deadlineSeen: bool
  /// History: a reservation was made after `deadlineSeen`.
  var reservedLate: bool

  pure val RULES: Rules = { roll: VOTERS, start: START, stop: STOP }
  pure val SIGNERS = VOTERS.union(STRANGERS)
  pure val PACKETS: Set[Packet] =
    tuples(SIGNERS, 1.to(MAX_REVISION), BALLOTS).map(((v, r, b)) =>
      { voter: v, revision: r, ballot: b, flaw: Sound }
    ).union(tuples(SIGNERS, 1.to(MAX_REVISION), FLAWED, Set(Unsigned, BadProof)).map(((v, r, b, f)) =>
      { voter: v, revision: r, ballot: b, flaw: f }
    ))

  type Reserved = { rows: List[Cast], reply: Outcome }

  /// The hosted adapter is specified separately from the local rule so that
  /// a check reordered in just one adapter can violate agreement.
  pure def reservationReadsClock(held: List[Cast], p: Packet): bool =
    p.flaw != Unsigned and VOTERS.contains(p.voter) and stored(held, p.voter, p.revision).length() == 0

  /// The same locked checks run before Lean and at reservation. The signature
  /// and roll are immutable for a packet in this model.
  pure def inspected(held: List[Cast], kept: List[Ticket], isFrozen: bool, isEnded: bool, time: int, p: Packet): Outcome = {
    pure val old = stored(held, p.voter, p.revision)
    pure val n = held.length()
    if (p.flaw == Unsigned) Refused("invalid-voter-signature")
    else if (not(VOTERS.contains(p.voter))) Refused("unknown-key")
    else if (old.length() > 0)
      if (p.flaw != Sound or old[0].ballot != p.ballot) Refused("revision-conflict")
      else if (old[0].slot < kept.length()) Accepted(kept[old[0].slot])
      else Pending
    else if (isFrozen or isEnded or time < START or time >= STOP) Refused("outside-window")
    else if (n >= 4294967295 or (n > 0 and time < held[n - 1].time)) Refused("invalid-clock-or-size")
    else if (p.revision != latestRevision(held, p.voter) + 1) Refused("revision-conflict")
    else Verifying
  }

  /// With no intervening step, both reads see the same state. For a delayed
  /// sound packet this is also the result of rechecking under the row lock.
  pure def submitted(held: List[Cast], kept: List[Ticket], isFrozen: bool, isEnded: bool, time: int, p: Packet): Reserved = {
    pure val first = inspected(held, kept, isFrozen, isEnded, time, p)
    if (first != Verifying) { rows: held, reply: first }
    else if (p.flaw == BadProof) { rows: held, reply: Refused("invalid-contest-proof") }
    else {
      pure val row = { slot: held.length(), time: time, voter: p.voter, revision: p.revision, ballot: p.ballot }
      { rows: held.append(row), reply: Pending }
    }
  }

  /// `lookup` over `sv_box.latest`: a pending replacement hides the older receipt.
  pure def looked(held: List[Cast], kept: List[Ticket], v: str): Outcome = {
    pure val newest = stored(held, v, latestRevision(held, v))
    if (not(VOTERS.contains(v))) Refused("unknown-key")
    else if (newest.length() == 0) NoReturn
    else if (newest[0].slot >= kept.length()) Pending
    else Latest(kept[newest[0].slot])
  }

  /// `reconstruct`: read `count` objects in slot order, compare each with the
  /// evidence if the primary supplies it, require that no object follows, and
  /// let the verifier inspect the result.
  pure def reconstruct(store: int -> Ticket, count: int, expected: Option[List[Ticket]]): Built = {
    pure val read = range(0, count).foldl(Whole([]), (sofar, i) =>
      match sofar {
        | Failed(code) => Failed(code)
        | Whole(board) =>
          if (not(store.keys().contains(i))) Failed("invalid-archive-row")
          else match expected {
            | Some(e) => if (store.get(i) != e[i]) Failed("archive-mismatch") else Whole(board.append(store.get(i)))
            | None => Whole(board.append(store.get(i)))
          }
      }
    )
    match read {
      | Failed(code) => Failed(code)
      | Whole(board) =>
        if (store.keys().contains(count)) Failed("stale-primary")
        else {
          pure val checked = replay(board.foldl([], (l, t) => l.append(t.row)), VOTERS, START, STOP)
          if (checked.error != "") Failed(checked.error) else Whole(board)
        }
    }
  }

  /// `recoverBoard`: rebuild from the archive alone and compare with the kept summary.
  pure def recoveredFrom(store: int -> Ticket, summary: List[Ticket]): Outcome =
    match reconstruct(store, summary.length(), None) {
      | Failed(code) => Refused(code)
      | Whole(board) => if (board == summary) Recovered(board) else Refused("recovery-mismatch")
    }

  pure def tickets(o: Outcome): Set[Ticket] =
    match o {
      | Accepted(t) => Set(t)
      | Latest(t) => Set(t)
      | _ => Set()
    }

  action primaryUnchanged = all { rows' = rows, evidence' = evidence, frozen' = frozen, ended' = ended }
  action archiveUnchanged = all { archive' = archive, signed' = signed }
  action deadlineUnchanged = all { deadlineSeen' = deadlineSeen, reservedLate' = reservedLate }
  action historyUnchanged = all { released' = released, checkpoint' = checkpoint, deadlineUnchanged }

  action init = all {
    rows' = [],
    evidence' = [],
    frozen' = false,
    ended' = false,
    archive' = Map(),
    signed' = 0,
    stage' = WORKERS.mapBy(w => Idle),
    now' = 0,
    checking' = None,
    reply' = Quiet,
    released' = Set(),
    checkpoint' = None,
    deadlineSeen' = false,
    reservedLate' = false,
  }

  /// On resumption a bad proof ends the call before the second transaction.
  /// A good proof rechecks the latest state, including any rival reservation.
  action finishSubmission(p: Packet, resuming: bool): bool = {
    val failed = resuming and p.flaw == BadProof
    val done = if (failed) { rows: rows, reply: Refused("invalid-contest-proof") }
      else submitted(rows, evidence, frozen, ended, now, p)
    val late = not(failed) and reservationReadsClock(rows, p) and now >= STOP
    all {
      rows' = done.rows,
      reply' = done.reply,
      released' = released.union(tickets(done.reply)),
      ended' = (ended or late),
      deadlineSeen' = (deadlineSeen or late),
      reservedLate' = (reservedLate or (deadlineSeen and done.rows != rows)),
      evidence' = evidence,
      frozen' = frozen,
      checkpoint' = checkpoint,
      archiveUnchanged,
      stage' = stage,
      now' = now,
      checking' = if (resuming) None else checking,
    }
  }

  action submit(p: Packet): bool = finishSubmission(p, false)

  /// Only a successful first read can pause. All immediate refusals, retries
  /// and deadline observations are already covered by submit.
  action pauseSubmission(p: Packet): bool = all {
    checking == None,
    inspected(rows, evidence, frozen, ended, now, p) == Verifying,
    checking' = Some(p),
    reply' = Verifying,
    now' = now,
    stage' = stage,
    primaryUnchanged,
    archiveUnchanged,
    historyUnchanged,
  }

  action resumeSubmission = match checking {
    | Some(p) => finishSubmission(p, true)
    | None => all {
        false, primaryUnchanged, archiveUnchanged, historyUnchanged,
        reply' = Quiet, now' = now, checking' = checking, stage' = stage,
      }
  }

  /// A voter asks for the status of their own key.
  action lookup(v: str): bool = {
    val found = looked(rows, evidence, v)
    all {
      reply' = found,
      released' = released.union(tickets(found)),
      checkpoint' = checkpoint,
      deadlineUnchanged,
      primaryUnchanged,
      archiveUnchanged,
      stage' = stage,
      now' = now,
      checking' = checking,
    }
  }

  /// `next_packet`: the reservation at the first slot without evidence.
  action fetch(w: str): bool = all {
    stage.get(w) == Idle,
    evidence.length() < rows.length(),
    not(frozen),
    stage' = stage.set(w, Fetched(rows[evidence.length()])),
    reply' = Quiet,
    primaryUnchanged,
    archiveUnchanged,
    historyUnchanged,
    now' = now,
    checking' = checking,
  }

  /// `archive.read` before signing.
  action probe(w: str): bool = all {
    stage' = stage.set(w, match stage.get(w) {
      | Fetched(row) =>
        if (archive.keys().contains(row.slot)) Retained({ row: row, object: archive.get(row.slot) })
        else Missing(row)
      | _ => stage.get(w)
    }),
    match stage.get(w) {
      | Fetched(_) => true
      | _ => false
    },
    reply' = Quiet,
    primaryUnchanged,
    archiveUnchanged,
    historyUnchanged,
    now' = now,
    checking' = checking,
  }

  /// Sign a receipt and call `archive.createOnce`, which keeps an existing object.
  /// `heard` is false when the response is lost: the attempt fails and the worker
  /// starts again from `next_packet`.
  action write(w: str, heard: bool): bool = all {
    signed < MAX_SIGNATURES,
    match stage.get(w) {
      | Missing(_) => true
      | _ => false
    },
    archive' = match stage.get(w) {
      | Missing(row) =>
        if (archive.keys().contains(row.slot)) archive
        else archive.put(row.slot, { row: row, salt: signed })
      | _ => archive
    },
    stage' = stage.set(w, match stage.get(w) {
      | Missing(row) => if (heard) Created(row) else Idle
      | _ => stage.get(w)
    }),
    signed' = signed + 1,
    reply' = Quiet,
    primaryUnchanged,
    historyUnchanged,
    now' = now,
    checking' = checking,
  }

  /// `archive.read` after the write. The worker goes on with what the archive holds.
  action readBack(w: str): bool = all {
    match stage.get(w) {
      | Created(_) => true
      | _ => false
    },
    stage' = stage.set(w, match stage.get(w) {
      | Created(row) =>
        if (archive.keys().contains(row.slot)) Retained({ row: row, object: archive.get(row.slot) })
        else Idle
      | _ => stage.get(w)
    }),
    reply' = match stage.get(w) {
      | Created(row) => if (archive.keys().contains(row.slot)) Quiet else Refused("missing-archive")
      | _ => Quiet
    },
    primaryUnchanged,
    archiveUnchanged,
    historyUnchanged,
    now' = now,
    checking' = checking,
  }

  /// Why `retainNext` stops with the object it read back, or "" if it does not:
  /// the check of the object against the fetched row, then `sv_box.confirm`.
  pure def confirmRefusal(held: List[Cast], kept: List[Ticket], s: Stage): str =
    match s {
      | Retained(got) =>
        if (got.object.row != got.row) "archive-conflict"
        else if (got.row.slot >= held.length() or got.row.slot > kept.length()) "out-of-order"
        else if (got.object.row != held[got.row.slot]) "archive-mismatch"
        else if (got.row.slot < kept.length() and kept[got.row.slot] != got.object) "conflicting-archive"
        else ""
      | _ => "not-retained"
    }

  /// The last checks and `sv_box.confirm`, which adds the evidence of the next
  /// slot or finds the same evidence already there.
  action confirm(w: str): bool = {
    val code = confirmRefusal(rows, evidence, stage.get(w))
    all {
      code != "not-retained",
      evidence' = match stage.get(w) {
        | Retained(got) =>
          if (code == "" and got.row.slot == evidence.length()) evidence.append(got.object) else evidence
        | _ => evidence
      },
      reply' = if (code == "") Quiet else Refused(code),
      stage' = stage.set(w, Idle),
      rows' = rows,
      frozen' = frozen,
      ended' = ended,
      archiveUnchanged,
      historyUnchanged,
      now' = now,
      checking' = checking,
    }
  }

  /// A worker stops and loses what it held.
  action crash(w: str): bool = all {
    stage.get(w) != Idle,
    stage' = stage.set(w, Idle),
    reply' = Quiet,
    primaryUnchanged,
    archiveUnchanged,
    historyUnchanged,
    now' = now,
    checking' = checking,
  }

  action tick = all {
    now < HORIZON,
    now' = now + 1,
    checking' = checking,
    reply' = Quiet,
    primaryUnchanged,
    archiveUnchanged,
    historyUnchanged,
    stage' = stage,
  }

  /// `sv_box.freeze`, then `reconstruct` against the evidence. The flag commits
  /// before the board is rebuilt. A freeze that reads the clock at the deadline
  /// or later stores the latch, also when reservations are still pending.
  action freeze = {
    val settled = now >= STOP and evidence.length() == rows.length()
    val built = reconstruct(archive, rows.length(), Some(evidence))
    all {
      frozen' = (frozen or settled),
      ended' = (ended or now >= STOP),
      deadlineSeen' = (deadlineSeen or now >= STOP),
      reservedLate' = reservedLate,
      reply' =
        if (now < STOP) Refused("still-open")
        else if (not(settled)) Refused("archive-pending")
        else match built {
          | Failed(code) => Refused(code)
          | Whole(board) => Exported(board)
        },
      checkpoint' =
        if (settled and checkpoint == None) match built {
          | Failed(_) => None
          | Whole(board) => Some(board)
        } else checkpoint,
      released' = released,
      rows' = rows,
      evidence' = evidence,
      archiveUnchanged,
      stage' = stage,
      now' = now,
      checking' = checking,
    }
  }

  /// `recoverBoard` with the kept summary. It reads the archive and nothing else.
  action recover = all {
    checkpoint != None,
    reply' = match checkpoint {
      | Some(summary) => recoveredFrom(archive, summary)
      | None => Quiet
    },
    primaryUnchanged,
    archiveUnchanged,
    historyUnchanged,
    stage' = stage,
    now' = now,
    checking' = checking,
  }

  /// Fault: the database clock steps back.
  action clockBack = all {
    now > 0,
    now' = now - 1,
    checking' = checking,
    reply' = Quiet,
    primaryUnchanged,
    archiveUnchanged,
    historyUnchanged,
    stage' = stage,
  }

  /// Fault outside the stated assumptions: the primary is replaced by an earlier
  /// snapshot of itself that held `keep` reservations and `kept` receipts. The
  /// latch was not set then: reservations were made after the snapshot.
  action primaryRollback(keep: int, kept: int): bool = all {
    keep < rows.length(),
    kept <= keep,
    kept <= evidence.length(),
    rows' = rows.slice(0, keep),
    evidence' = evidence.slice(0, kept),
    frozen' = false,
    ended' = false,
    stage' = WORKERS.mapBy(w => Idle),
    reply' = Quiet,
    archiveUnchanged,
    historyUnchanged,
    now' = now,
    checking' = checking,
  }

  /// Fault outside the stated assumptions: the archive loses one object.
  action archiveLoss(slot: int): bool = all {
    archive.keys().contains(slot),
    archive' = archive.keys().exclude(Set(slot)).mapBy(k => archive.get(k)),
    signed' = signed,
    reply' = Quiet,
    primaryUnchanged,
    historyUnchanged,
    stage' = stage,
    now' = now,
    checking' = checking,
  }

  action submitAny = {
    nondet p = PACKETS.oneOf()
    submit(p)
  }
  action pauseAny = {
    nondet p = PACKETS.oneOf()
    pauseSubmission(p)
  }
  action lookupAny = {
    nondet v = SIGNERS.oneOf()
    lookup(v)
  }
  action workerAny = {
    nondet w = WORKERS.oneOf()
    nondet heard = Set(true, false).oneOf()
    any { fetch(w), probe(w), write(w, heard), readBack(w), confirm(w), crash(w) }
  }
  action rollbackAny = {
    nondet keep = 0.to(MAX_REVISION * VOTERS.size()).oneOf()
    nondet kept = 0.to(MAX_REVISION * VOTERS.size()).oneOf()
    primaryRollback(keep, kept)
  }
  action lossAny = {
    nondet slot = 0.to(MAX_REVISION * VOTERS.size()).oneOf()
    archiveLoss(slot)
  }

  /// A durable primary, an archive that keeps what it was given, and a clock
  /// that does not go back. Workers race, stop and lose responses.
  action step = any { submitAny, lookupAny, workerAny, tick, freeze, recover }
  /// The same with a clock that can step back. Every invariant holds here too.
  action stepSkew = any { step, clockBack }
  /// All routine interleavings and one slow verifier alongside other requests.
  action stepInterleaved = any { stepSkew, pauseAny, resumeSubmission }
  /// The same with a primary that can be restored from an older snapshot.
  action stepRollback = any { step, rollbackAny }
  /// The same with an archive that can lose objects.
  action stepLoss = any { step, lossAny }
  /// Both faults together.
  action stepBoth = any { step, rollbackAny, lossAny }

  // ---------------------------------------------------------------------------
  // Properties. Those declared `invariant` hold under `step` and `stepSkew`.

  val retained = evidence.length()
  val acknowledged = rows.slice(0, retained)

  /// Slots are contiguous from 0.
  invariant slotsContiguous = rows.indices().forall(i => rows[i].slot == i)

  /// For each voter the reserved revisions, in slot order, are exactly 1..m.
  invariant revisionsInOrder = VOTERS.forall(v => {
    val mine = rows.select(c => c.voter == v)
    mine.indices().forall(i => mine[i].revision == i + 1)
  })

  /// Every reservation time is inside the window and times do not go back.
  invariant insideTheWindow = rows.indices().forall(i => and {
    START <= rows[i].time,
    rows[i].time < STOP,
    i == 0 or rows[i - 1].time <= rows[i].time,
  })

  /// The verifier accepts the reservations as a record, and the retained prefix too.
  invariant verifierAccepts = and {
    replay(rows, VOTERS, START, STOP).error == "",
    replay(acknowledged, VOTERS, START, STOP).error == "",
  }

  /// The reservation rule adds a row exactly when the local intake would, and
  /// the same row. The refusal and clock-read checks below are independent.
  invariant reservesWhatLocalAdmits = PACKETS.forall(p => {
    val first = precheck(RULES, rows, frozen, ended, now, p)
    val local = if (first == Verify) transact(RULES, rows, frozen, ended, now, p) else first
    submitted(rows, evidence, frozen, ended, now, p).rows == rowsAfter(rows, local)
  })

  /// Once this database has read the clock at the deadline it reserves nothing,
  /// whatever the clock reads later.
  invariant nothingAfterTheDeadline = not(reservedLate)

  /// A receipt is released only after the archive holds exactly that row with
  /// that signature: every piece of evidence is the object under its slot key.
  invariant evidenceIsArchived = evidence.indices().forall(i => and {
    archive.keys().contains(i),
    archive.get(i) == evidence[i],
    evidence[i].row == rows[i],
  })

  /// The archive holds one object per slot, for the reserved row of that slot,
  /// and nothing beyond the slot being retained.
  invariant archiveHoldsReservedRows = archive.keys().forall(s => and {
    s <= retained,
    s < rows.length(),
    archive.get(s).row == rows[s],
  })

  /// A reservation is not a receipt. Whatever a voter was given as a receipt is
  /// the evidence of a retained slot, and it stays that.
  invariant releasedIsRetained = released.forall(t => and {
    t.row.slot < retained,
    evidence[t.row.slot] == t,
  })

  /// A pending return is never reported as accepted: `submit` answers an exact
  /// retry of a reserved row with its evidence if retained, else with pending.
  invariant pendingIsNotAccepted = rows.indices().forall(i =>
    submitted(rows, evidence, frozen, ended, now, packetOf(rows[i])) == {
      rows: rows,
      reply: if (i < retained) Accepted(evidence[i]) else Pending,
    }
  )

  /// A slot never has two receipts: a lost response or a second worker does not
  /// duplicate the return.
  invariant oneReceiptPerSlot = released.forall(a => released.forall(b =>
    a.row.slot == b.row.slot implies a == b
  ))

  /// The verifier classes every released receipt as counted or superseded on
  /// the retained prefix.
  invariant receiptsVerify = released.forall(t =>
    Set("counted", "superseded").contains(
      receiptStatus(acknowledged, replay(acknowledged, VOTERS, START, STOP), t.row)
    )
  )

  /// A frozen poll has no pending reservation, and the exported board is the evidence.
  invariant frozenBoardIsComplete = and {
    frozen implies retained == rows.length(),
    checkpoint != None implies frozen and checkpoint == Some(evidence),
  }

  /// Recovery from the archive alone reproduces the exported board.
  invariant recoveryReproducesTheBoard = match checkpoint {
    | Some(summary) => recoveredFrom(archive, summary) == Recovered(summary)
    | None => true
  }

  /// With a lost object or a rolled back primary, recovery reproduces the
  /// exported board or refuses. Holds under every step relation here.
  val recoveryNeverInvents = match checkpoint {
    | Some(summary) => {
        val outcome = recoveredFrom(archive, summary)
        outcome == Recovered(summary) or match outcome {
          | Refused(_) => true
          | _ => false
        }
      }
    | None => true
  }

  /// No exported board drops a released receipt. Holds under `stepRollback` and
  /// under `stepLoss`: a board is exported only if the archive holds every
  /// retained row and nothing after them.
  val exportKeepsReleased = match checkpoint {
    | Some(summary) => released.forall(t => t.row.slot < summary.length() and summary[t.row.slot] == t)
    | None => true
  }

  /// Reached under `stepRollback`: a voter holds a receipt that the primary no
  /// longer has.
  observation receiptMissingFromPrimary = released.exists(t =>
    t.row.slot >= retained or evidence[t.row.slot] != t
  )

  /// Reached under `stepBoth`: an exported board without a released receipt.
  observation exportDropsReceipt = not(exportKeepsReleased)
  /// Reached under `stepBoth`: both stores lost a retained slot, the voter sent
  /// the return again, and a worker signed a second receipt for that slot.
  observation slotSignedTwice = not(oneReceiptPerSlot)

  /// The refusal code of each adapter for the same request in the same state.
  pure def localCode(held: List[Cast], isFrozen: bool, isEnded: bool, time: int, p: Packet): str = {
    pure val first = precheck(RULES, held, isFrozen, isEnded, time, p)
    match (if (first == Verify) transact(RULES, held, isFrozen, isEnded, time, p) else first) {
      | Refuse(code) => code
      | _ => ""
    }
  }
  pure def hostedCode(held: List[Cast], kept: List[Ticket], isFrozen: bool, isEnded: bool, time: int, p: Packet): str =
    match submitted(held, kept, isFrozen, isEnded, time, p).reply {
      | Refused(code) => code
      | _ => ""
    }

  /// Agreement includes the refusal code, whether the verifier is called,
  /// and whether a precheck at the deadline must latch the poll.
  invariant adaptersAgree = PACKETS.forall(p => and {
    localCode(rows, frozen, ended, now, p) == hostedCode(rows, evidence, frozen, ended, now, p),
    (precheck(RULES, rows, frozen, ended, now, p) == Verify) ==
      (inspected(rows, evidence, frozen, ended, now, p) == Verifying),
    precheckReadsClock(RULES, rows, p) == reservationReadsClock(rows, p),
  })
}

/// The instance used for simulation and scenario tests.
module hosted {
  import verifier.* from "./verifier"
  import admission.* from "./admission"
  import hostedProtocol(
    VOTERS = Set("alice", "bob"),
    STRANGERS = Set("mallory"),
    MAX_REVISION = 3,
    BALLOTS = Set("x", "y"),
    FLAWED = Set("x"),
    START = 1,
    STOP = 3,
    HORIZON = 4,
    WORKERS = Set("w1", "w2"),
    MAX_SIGNATURES = 8
  ).*

  pure def sound(v: str, r: int, b: str): Packet = { voter: v, revision: r, ballot: b, flaw: Sound }
  pure def row(s: int, t: int, v: str, r: int, b: str): Cast =
    { slot: s, time: t, voter: v, revision: r, ballot: b }
  pure val a1 = sound("alice", 1, "x")
  pure val a2 = sound("alice", 2, "y")
  pure val b1 = sound("bob", 1, "y")
  pure val t0 = { row: row(0, 1, "alice", 1, "x"), salt: 0 }

  /// One worker takes the next reservation through to its evidence.
  run retain(w: str): bool = fetch(w).then(probe(w)).then(write(w, true)).then(readBack(w)).then(confirm(w))

  /// A reservation is pending until the archive holds it and it was read back.
  run pendingThenAcceptedTest = init.then(tick)
    .then(submit(a1)).expect(reply == Pending)
    .then(lookup("alice")).expect(reply == Pending)
    .then(submit(a1)).expect(reply == Pending and rows.length() == 1)
    .then(fetch("w1")).then(probe("w1")).then(write("w1", true))
    .then(submit(a1)).expect(reply == Pending and archive.keys() == Set(0))
    .then(readBack("w1")).then(lookup("alice")).expect(reply == Pending)
    .then(confirm("w1"))
    .then(submit(a1)).expect(reply == Accepted(t0))
    .then(lookup("alice")).expect(reply == Latest(t0))
    .expect(released == Set(t0))

  /// A pending replacement hides the older receipt from a status lookup. An exact
  /// retry of the older envelope still returns its own receipt.
  run pendingReplacementTest = init.then(tick)
    .then(submit(a1)).then(retain("w1"))
    .then(submit(a2)).expect(reply == Pending)
    .then(lookup("alice")).expect(reply == Pending)
    .then(submit(a1)).expect(reply == Accepted(t0))
    .then(retain("w2"))
    .then(lookup("alice")).expect(reply == Latest({ row: row(1, 1, "alice", 2, "y"), salt: 1 }))

  /// The archive stores the object and the response is lost. The retry finds the
  /// object, signs nothing new and releases the signature that was stored.
  run lostArchiveResponseTest = init.then(tick)
    .then(submit(a1))
    .then(fetch("w1")).then(probe("w1")).then(write("w1", false))
    .expect(stage.get("w1") == Idle and archive.get(0) == t0 and evidence == [])
    .then(lookup("alice")).expect(reply == Pending)
    .then(fetch("w1")).then(probe("w1")).expect(stage.get("w1") == Retained({ row: t0.row, object: t0 }))
    .then(confirm("w1")).expect(signed == 1 and evidence == [t0])
    .then(submit(a1)).expect(reply == Accepted(t0))

  /// Two workers sign the same slot with different salts. The archive keeps the
  /// first object and both workers confirm that one.
  run racingWorkersTest = init.then(tick)
    .then(submit(a1))
    .then(fetch("w1")).then(fetch("w2")).then(probe("w1")).then(probe("w2"))
    .then(write("w2", true)).then(write("w1", true)).expect(signed == 2)
    .then(readBack("w1")).then(readBack("w2"))
    .then(confirm("w1")).then(confirm("w2")).expect(reply == Quiet)
    .expect(evidence == [{ row: t0.row, salt: 0 }] and archive.get(0).salt == 0)

  /// A worker stops between the archive write and the confirmation. Nothing was
  /// released, and the next worker completes the same object.
  run crashBeforeConfirmTest = init.then(tick)
    .then(submit(a1))
    .then(fetch("w1")).then(probe("w1")).then(write("w1", true)).then(readBack("w1")).then(crash("w1"))
    .expect(evidence == [] and released == Set())
    .then(fetch("w2")).then(probe("w2")).then(confirm("w2"))
    .expect(evidence == [t0])

  /// A reservation made in the window is retained after the deadline, and the
  /// poll cannot freeze before that. Recovery then reproduces the board.
  run freezeWaitsForArchiveTest = init.then(tick)
    .then(submit(a1)).then(tick).then(tick)
    .then(submit(b1)).expect(reply == Refused("outside-window"))
    .then(freeze).expect(reply == Refused("archive-pending") and not(frozen))
    .then(retain("w1"))
    .then(freeze).expect(reply == Exported([t0]) and frozen)
    .then(recover).expect(reply == Recovered([t0]))
    .then(submit(a1)).expect(reply == Accepted(t0))
    .then(fetch("w1").fail())

  /// Checks in precedence order, including errors that overlap.
  run adapterCodesTest = init
    .expect(adaptersAgree)
    .then(submit(a2)).expect(reply == Refused("outside-window"))
    .then(submit({ ...a1, voter: "mallory", flaw: Unsigned })).expect(reply == Refused("invalid-voter-signature"))
    .then(submit({ ...a1, voter: "mallory" })).expect(reply == Refused("unknown-key"))
    .then(tick).expect(adaptersAgree)
    .then(submit({ ...a2, flaw: BadProof })).expect(reply == Refused("revision-conflict"))
    .then(submit({ ...a1, flaw: BadProof })).expect(reply == Refused("invalid-contest-proof"))
    .then(tick).then(submit(a1)).then(clockBack).expect(adaptersAgree)
    .then(submit({ ...b1, revision: 2 })).expect(reply == Refused("invalid-clock-or-size"))
    .then(submit({ ...a1, flaw: BadProof })).expect(reply == Refused("revision-conflict"))

  /// A rival, a retained retry and a clock rollback can intervene before reserve.
  run reservationRaceTest = init.then(tick)
    .then(pauseSubmission({ ...a1, ballot: "y" })).then(submit(a1))
    .then(resumeSubmission).expect(reply == Refused("revision-conflict"))
    .then(pauseSubmission(a2)).then(submit(a2))
    .then(retain("w1")).then(retain("w2")).then(resumeSubmission)
    .expect(reply == Accepted(evidence[1]) and rows.length() == 2)
    .then(tick).then(pauseSubmission(b1)).then(submit(sound("alice", 3, "x")))
    .then(clockBack).then(resumeSubmission).expect(reply == Refused("invalid-clock-or-size"))

  run proofBeforeSecondClockTest = init.then(tick)
    .then(pauseSubmission({ ...a1, flaw: BadProof })).then(submit(a1))
    .then(tick).then(tick).then(resumeSubmission)
    .expect(reply == Refused("invalid-contest-proof") and not(ended))
    .then(submit(a1)).expect(reply == Pending and not(ended))
    .then(submit({ ...a1, flaw: BadProof })).expect(reply == Refused("revision-conflict") and not(ended))
    .then(submit({ ...b1, revision: 2, flaw: BadProof }))
    .expect(reply == Refused("outside-window") and ended)
    .then(clockBack).then(submit(b1)).expect(reply == Refused("outside-window"))

  run reservationCutoffTest = init.then(tick).then(pauseSubmission(a1))
    .then(tick).then(tick).then(resumeSubmission)
    .expect(reply == Refused("outside-window") and ended and rows == [])

  /// The deadline is a latch. A reservation reads the clock at the deadline.
  /// The clock then steps back into the window and nothing is reserved. A
  /// return reserved before still gets its answer and its receipt.
  run deadlineLatchTest = init.then(tick)
    .then(submit(a1)).expect(reply == Pending)
    .then(tick).then(tick).expect(now == STOP and not(ended))
    .then(submit(b1)).expect(reply == Refused("outside-window") and ended)
    .then(clockBack).expect(now < STOP)
    .then(submit(b1)).expect(reply == Refused("outside-window"))
    .then(submit(a1)).expect(reply == Pending)
    .then(retain("w1"))
    .then(submit(a1)).expect(reply == Accepted(t0))
    .then(freeze).expect(reply == Refused("still-open"))
    .expect(rows.length() == 1 and nothingAfterTheDeadline)

  /// A freeze that must wait for the archive has still read the deadline. The
  /// clock steps back and nothing is reserved while the queue drains.
  run freezeLatchTest = init.then(tick)
    .then(submit(a1))
    .then(tick).then(tick)
    .then(freeze).expect(reply == Refused("archive-pending") and ended and not(frozen))
    .then(clockBack)
    .then(submit(b1)).expect(reply == Refused("outside-window"))
    .then(retain("w1"))
    .then(tick)
    .then(freeze).expect(reply == Exported([t0]) and frozen)
    .expect(nothingAfterTheDeadline)

  /// Outside the assumptions. The primary is restored without a released
  /// reservation. The voter's receipt is no longer in the primary, and the
  /// archive object makes freeze refuse.
  run stalePrimaryTest = init.then(tick)
    .then(submit(a1)).then(retain("w1")).then(lookup("alice")).expect(reply == Latest(t0))
    .then(primaryRollback(0, 0))
    .expect(not(releasedIsRetained))
    .then(lookup("alice")).expect(reply == NoReturn)
    .then(tick).then(tick)
    .then(freeze).expect(reply == Refused("stale-primary") and checkpoint == None)

  /// Outside the assumptions. After the rollback another return takes the slot.
  /// The worker finds the first object under that key and stops, so the new
  /// return stays pending and the poll cannot freeze.
  run reusedSlotTest = init.then(tick)
    .then(submit(a1)).then(retain("w1")).then(lookup("alice"))
    .then(primaryRollback(0, 0))
    .then(submit(b1)).expect(reply == Pending)
    .then(fetch("w1")).then(probe("w1")).then(confirm("w1")).expect(reply == Refused("archive-conflict"))
    .then(lookup("bob")).expect(reply == Pending)
    .then(tick).then(tick)
    .then(freeze).expect(reply == Refused("archive-pending"))
    .expect(exportKeepsReleased)

  /// Outside the assumptions. The archive loses an object after the export, and
  /// recovery refuses.
  run archiveLossTest = init.then(tick)
    .then(submit(a1)).then(retain("w1"))
    .then(tick).then(tick).then(freeze).expect(reply == Exported([t0]))
    .then(archiveLoss(0))
    .then(recover).expect(reply == Refused("invalid-archive-row"))
    .expect(not(recoveryReproducesTheBoard) and recoveryNeverInvents)

  /// Outside the assumptions, both faults. The primary and the archive lose the
  /// same return, and a board is exported without a receipt a voter holds.
  run lostEverywhereTest = init.then(tick)
    .then(submit(a1)).then(retain("w1")).then(lookup("alice")).expect(reply == Latest(t0))
    .then(primaryRollback(0, 0)).then(archiveLoss(0))
    .then(tick).then(tick)
    .then(freeze).expect(reply == Exported([]))
    .expect(not(exportKeepsReleased))
}

/// A smaller instance whose reachable states are enumerated.
module hostedSmall {
  import hostedProtocol(
    VOTERS = Set("alice"),
    STRANGERS = Set(),
    MAX_REVISION = 2,
    BALLOTS = Set("x", "y"),
    FLAWED = Set(),
    START = 1,
    STOP = 3,
    HORIZON = 3,
    WORKERS = Set("w1", "w2"),
    MAX_SIGNATURES = 3
  ).*
}

/// Two voters and one ballot each: more slots, no rival envelopes.
module hostedPair {
  import hostedProtocol(
    VOTERS = Set("alice", "bob"),
    STRANGERS = Set(),
    MAX_REVISION = 2,
    BALLOTS = Set("x"),
    FLAWED = Set(),
    START = 1,
    STOP = 3,
    HORIZON = 3,
    WORKERS = Set("w1", "w2"),
    MAX_SIGNATURES = 5
  ).*
}

/// One late verifier, a rival and a damaged packet. The larger instances
/// separately enumerate archive faults and workers racing to retain a row.
module hostedRace {
  import hostedProtocol(
    VOTERS = Set("alice"),
    STRANGERS = Set(),
    MAX_REVISION = 1,
    BALLOTS = Set("x", "y"),
    FLAWED = Set("x"),
    START = 1,
    STOP = 3,
    HORIZON = 3,
    WORKERS = Set("w1"),
    MAX_SIGNATURES = 1
  ).*
}
