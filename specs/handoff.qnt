// -*- mode: Bluespec; -*-

/// Writer generations, fencing and the controlled handoff of a hosted poll.
///
/// Code modelled: `writerGate`, `halt`, `settle`, `challenge`, `attest`,
/// `certify`, `stagePromotion` and `finishPromotion` in
/// deploy/postgres/recovery.ts, `sv_guard.enter`, `offer` and `retain` in
/// deploy/postgres/authority.sql, the `gate` branches of `submit`, `lookup`,
/// `retainNext` and `freeze` in deploy/postgres/intake.ts, and the `retired`,
/// `writer_hash` and `instance` conditions of deploy/postgres/001_intake.sql.
///
/// Abstraction. A return is a name, and it carries its one signed row: the
/// authority keeps the first row offered for a slot, so every later step uses
/// those bytes. hosted.qnt covers racing signatures where there is no authority.
/// Revisions, the voting window and the admission rule are in intake.qnt. The
/// four witnesses are one honest quorum with one cursor: witness.qnt shows that
/// certified prefixes are ordered when the witnesses keep their state. A writer
/// process is a token binding and the database it is pointed at. An archive
/// worker is the set of rows it has been cleared to offer, each with the
/// database it read the row from, so any number of workers can stop and resume
/// at any point.
///
/// docs/recovery.md states what the runtime checks assume: "one trusted primary
/// per binding, durable independent authority state, uncompromised application
/// paths and independently held witness state", and an archive that keeps what
/// it retained. `step` is the protocol under all of them. Each other step
/// relation removes one and names what then fails.
module handoffProtocol {
  /// Writer token bindings. `FIRST` is the binding of the first writer.
  const BINDINGS: Set[str]
  const FIRST: str
  /// Ballot databases. `HOME` is the primary of the first writer.
  const DBS: Set[str]
  const HOME: str
  /// Returns that voters submit.
  const ROWS: Set[str]

  /// One ballot database: `sv_box.poll` with its admissions and evidence.
  type Db = {
    made: bool,       // the schema holds this poll
    writer: str,      // poll.writer_hash
    instance: str,    // poll.instance: a label that a byte copy keeps
    retired: bool,    // poll.retired
    latched: bool,    // poll.ended, set when this database observes the cutoff
    frozen: bool,     // poll.frozen
    rows: List[str],  // admissions in slot order
    kept: int,        // poll.retained: the first `kept` rows have evidence
    born: int,        // the rows it was created with: none, or a certified prefix
  }
  /// A handoff certificate: a quorum signed that generation `gen` stopped at
  /// exactly `prefix` and that `heir` is the binding of the next writer.
  type Cert = { gen: int, prefix: List[str], heir: str }
  /// What an archive worker holds after `next_packet` and the gate: its token,
  /// the database it is pointed at, and the slot and the row it read there.
  type Task = { token: str, home: str, slot: int, row: str }

  // The authority (`sv_guard.writer`, `record`, `transition`).
  var gen: int
  /// The binding of the current writer.
  var owner: str
  var stopped: bool
  /// The successor named by `halt`, or "".
  var heir: str
  /// The retained rows in slot order. The chain head commits to this list.
  var records: List[str]
  /// The one signed row offered and not yet retained, or "".
  var intent: str
  /// Bindings that have held a generation.
  var spent: Set[str]
  /// The instance bound to the current generation (`transition.instance`). The
  /// code uses '' for the first primary and a random label for each staged
  /// target. Here an instance is named after the database it was created in.
  var winner: str
  /// The certified prefix that the current generation was claimed with.
  var basis: List[str]

  /// The archive: the row first created under each slot key.
  var archive: int -> str
  /// The ballot databases.
  var db: str -> Db
  /// Archive workers in flight.
  var cleared: Set[Task]
  /// The longest prefix a quorum of witnesses has signed.
  var cursor: List[str]
  /// Handoff certificates that exist.
  var certs: Set[Cert]
  /// Monotone cutoff bit in sv_guard.writer, inherited on activation.
  var carried: bool
  /// History only: a serving primary observed the cutoff.
  var ended: bool

  /// History: receipts given to voters, as (slot, return).
  var released: Set[(int, str)]
  /// History: returns that a voter was told are reserved.
  var reserved: Set[str]
  /// History: the longest prefix ever witnessed. A witness that loses its cursor
  /// does not change this.
  var witnessed: List[str]
  /// History: a handoff certificate was issued for a prefix without a released
  /// receipt, or for a prefix that does not extend the witnessed one.
  var certificateDroppedReceipt: bool
  var certificateDroppedWitnessed: bool

  pure val NO_DB: Db =
    { made: false, writer: "", instance: "", retired: false, frozen: false, latched: false, rows: [], kept: 0, born: 0 }

  pure def holds(rows: List[str], r: str): bool = rows.indices().exists(i => rows[i] == r)
  pure def startsWith(longer: List[str], shorter: List[str]): bool = and {
    shorter.length() <= longer.length(),
    shorter.indices().forall(i => shorter[i] == longer[i]),
  }
  def evidence(d: str): List[str] = db.get(d).rows.slice(0, db.get(d).kept)

  /// `sv_guard.enter`: the token is the current writer's and it is not stopped.
  def entered(t: str): bool = owner == t and not(stopped)
  /// `sv_box.prefix` returns a row: the poll is bound to this token and not retired.
  def bound(t: str, d: str): bool = db.get(d).made and db.get(d).writer == t and not(db.get(d).retired)
  /// The gate's comparison answers "current": the primary and the authority
  /// agree on the retained prefix.
  def agrees(d: str): bool = evidence(d) == records
  /// What every gated operation needs before and after it runs. A caller that
  /// finds the primary one row behind looks again a few times before it is
  /// refused. Each look is this comparison, so the wait adds no step.
  def serving(t: str, d: str): bool = entered(t) and bound(t, d) and agrees(d)
  /// The archive holds exactly these rows under the first slot keys.
  def archived(rows: List[str]): bool =
    rows.indices().forall(i => archive.keys().contains(i) and archive.get(i) == rows[i])

  action authorityKept = all {
    gen' = gen, owner' = owner, stopped' = stopped, heir' = heir, records' = records,
    intent' = intent, spent' = spent, winner' = winner, basis' = basis,
  }
  action witnessesKept = all { cursor' = cursor, certs' = certs }
  action ghostsKept = all {
    witnessed' = witnessed,
    certificateDroppedReceipt' = certificateDroppedReceipt,
    certificateDroppedWitnessed' = certificateDroppedWitnessed,
  }
  action historyKept = all { released' = released, reserved' = reserved, ghostsKept }

  action init = all {
    gen' = 1,
    owner' = FIRST,
    stopped' = false,
    heir' = "",
    records' = [],
    intent' = "",
    spent' = Set(FIRST),
    winner' = HOME,
    basis' = [],
    archive' = Map(),
    db' = DBS.mapBy(d => if (d == HOME) { ...NO_DB, made: true, writer: FIRST, instance: HOME } else NO_DB),
    cleared' = Set(),
    cursor' = [],
    certs' = Set(),
    ended' = false, carried' = false,
    released' = Set(),
    reserved' = Set(),
    witnessed' = [],
    certificateDroppedReceipt' = false,
    certificateDroppedWitnessed' = false,
  }

  /// `submit` through the gate: a new return is reserved at the next slot.
  def mayReserve(t: str, d: str, r: str): bool = and {
    serving(t, d),
    not(db.get(d).frozen),
    not(db.get(d).latched),
    not(db.get(d).rows.holds(r)),
  }
  action reserve(t: str, d: str, r: str): bool = all {
    mayReserve(t, d, r),
    db' = db.set(d, { ...db.get(d), rows: db.get(d).rows.append(r) }),
    reserved' = reserved.union(Set(r)),
    released' = released,
    ghostsKept,
    authorityKept, archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried,
  }

  /// `retainNext` up to the gate: `next_packet` returns the first row without
  /// evidence, the archive has no object for its slot, and the gate passes.
  def mayClear(t: str, d: str): bool = and {
    serving(t, d),
    not(db.get(d).frozen),
    db.get(d).kept < db.get(d).rows.length(),
    not(archive.keys().contains(db.get(d).kept)),
  }
  action clear(t: str, d: str): bool = all {
    mayClear(t, d),
    cleared' = cleared.union(Set({
      token: t, home: d, slot: db.get(d).kept, row: db.get(d).rows[db.get(d).kept],
    })),
    authorityKept, archive' = archive, db' = db, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  /// `sv_guard.offer`: the authority alone decides. It keeps the first row
  /// offered for its next slot and returns that row to every later offer.
  def mayOffer(k: Task): bool = cleared.contains(k) and entered(k.token) and k.slot == records.length()
  action offer(k: Task): bool = all {
    mayOffer(k),
    intent' = if (intent == "") k.row else intent,
    gen' = gen, owner' = owner, stopped' = stopped, heir' = heir, records' = records,
    spent' = spent, winner' = winner, basis' = basis,
    archive' = archive, db' = db, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  /// `archive.createOnce` with the offered row. No gate covers this call: a
  /// worker that was given the intent can make it at any later time.
  action store = all {
    intent != "",
    archive' =
      if (archive.keys().contains(records.length())) archive
      else archive.put(records.length(), intent),
    authorityKept, db' = db, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  /// `gate.retain` after the read-back, one authority transaction. The worker's
  /// row is the archived row ("archive-conflict"). `sv_guard.retain` takes the
  /// archived row if it is the intent ("authority-archive-conflict") and
  /// advances the prefix under a lock on the writer row. Then the gate reads the
  /// worker's own primary and compares it with the advanced prefix: it must
  /// still be bound and not retired, and be exactly one row behind at this slot,
  /// or current ("authority-prefix-disagreement"). The comparison is of counts
  /// and chain heads. If it fails the transaction rolls back and the authority
  /// keeps its prefix and its intent, so no step is taken. `halt` takes the same
  /// lock first, so it cannot retire the primary between the two halves.
  def mayRetain(k: Task): bool = and {
    cleared.contains(k),
    archive.keys().contains(k.slot),
    archive.get(k.slot) == k.row,
    entered(k.token),
    k.slot == records.length(),
    intent == k.row,
    bound(k.token, k.home),
    evidence(k.home) == records or evidence(k.home) == records.append(k.row),
  }
  action retain(k: Task): bool = all {
    mayRetain(k),
    records' = records.append(k.row),
    intent' = "",
    gen' = gen, owner' = owner, stopped' = stopped, heir' = heir,
    spent' = spent, winner' = winner, basis' = basis,
    archive' = archive, db' = db, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  /// A worker that starts when the object is already in the archive. It skips
  /// the first gate and the offer: `next_packet` gives it the first row of its
  /// database `d` without evidence, the archived row is that row, and it calls
  /// `gate.retain` like any other worker. With one primary per binding the
  /// worker that offered the row reads the same database, so this is a step
  /// that `retain` already makes. It adds steps only under `stepClone`.
  def mayRetainFound(t: str, d: str): bool = and {
    bound(t, d),
    not(db.get(d).frozen),
    db.get(d).kept < db.get(d).rows.length(),
    archive.keys().contains(db.get(d).kept),
    archive.get(db.get(d).kept) == db.get(d).rows[db.get(d).kept],
    entered(t),
    db.get(d).kept == records.length(),
    intent == db.get(d).rows[db.get(d).kept],
    evidence(d) == records,
  }
  action retainFound(t: str, d: str): bool = all {
    mayRetainFound(t, d),
    records' = records.append(intent),
    intent' = "",
    gen' = gen, owner' = owner, stopped' = stopped, heir' = heir,
    spent' = spent, winner' = winner, basis' = basis,
    archive' = archive, db' = db, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  /// `gate.run(confirm, slot)`: the one catch-up the gate allows. The primary is
  /// exactly one row behind the authority, `sv_box.confirm` adds the evidence of
  /// that row, and afterwards the two agree.
  def mayConfirm(t: str, d: str): bool = and {
    entered(t),
    bound(t, d),
    db.get(d).kept < db.get(d).rows.length(),
    db.get(d).kept == records.length() - 1,
    evidence(d) == records.slice(0, db.get(d).kept),
    archive.keys().contains(db.get(d).kept),
    archive.get(db.get(d).kept) == db.get(d).rows[db.get(d).kept],
    db.get(d).rows[db.get(d).kept] == records[db.get(d).kept],
  }
  action confirm(t: str, d: str): bool = all {
    mayConfirm(t, d),
    db' = db.set(d, { ...db.get(d), kept: db.get(d).kept + 1 }),
    authorityKept, archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  /// A voter is given the receipt of a retained slot, by a retry or a lookup.
  def mayRelease(t: str, d: str, slot: int): bool =
    serving(t, d) and slot >= 0 and slot < db.get(d).kept
  action release(t: str, d: str, slot: int): bool = all {
    mayRelease(t, d, slot),
    released' = released.union(Set((slot, db.get(d).rows[slot]))),
    reserved' = reserved,
    ghostsKept,
    authorityKept, archive' = archive, db' = db, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried,
  }

  /// `freeze` through the gate, after the end of voting, with nothing pending.
  action freeze(t: str, d: str): bool = all {
    serving(t, d),
    db.get(d).latched,
    db.get(d).kept == db.get(d).rows.length(),
    db' = db.set(d, { ...db.get(d), frozen: true }),
    authorityKept, archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  action deadline = all {
    not(ended),
    serving(owner, winner),
    ended' = true, carried' = carried,
    db' = db.set(winner, { ...db.get(winner), latched: true }),
    authorityKept, archive' = archive, cleared' = cleared, witnessesKept, historyKept,
  }

  /// What `halt` requires of database `d` before it retires it: `d` carries the
  /// current binding and is the instance the authority bound to this generation
  /// ("wrong-primary"), is not frozen ("already-frozen"), does not lead the
  /// authority ("authority-rollback") or differ from it
  /// ("authority-prefix-disagreement"), and has no reservation that the
  /// authority does not protect ("drain-required", "authority-intent-conflict").
  /// A candidate that lost an earlier promotion has the binding and another
  /// instance. A byte copy of the source has both. A source that is already
  /// retired is not refused, so a lost `halt` can be repeated.
  def haltAccepts(d: str): bool = and {
    db.get(d).made,
    db.get(d).writer == owner,
    db.get(d).instance == winner,
    not(db.get(d).frozen),
    db.get(d).kept <= records.length(),
    evidence(d) == records.slice(0, db.get(d).kept),
    db.get(d).rows.length() == db.get(d).kept or and {
      db.get(d).kept == records.length(),
      db.get(d).rows.length() == db.get(d).kept + 1,
      intent != "",
      intent == db.get(d).rows[db.get(d).kept],
    },
  }
  /// `halt` first claims the stop at the authority: the successor is new
  /// ("reused-writer") and the generation is active ("writer-fenced"). Then it
  /// checks the source.
  def mayHalt(d: str, s: str): bool = and {
    BINDINGS.contains(s),
    s != owner,
    not(spent.contains(s)),
    not(stopped),
    haltAccepts(d),
  }
  /// The generation is active, its database is retired, and `halt` refuses that
  /// database. Nothing confirms a row in a retired database, `settle` needs a
  /// stopped generation, and `finishPromotion` enables only a staged target,
  /// which `halt` accepts. The procedure has no step for this state.
  def stranded: bool = not(stopped) and db.get(winner).retired and not(haltAccepts(winner))

  /// `halt`: retire the source, then stop the generation and name the successor.
  action halt(d: str, s: str): bool = all {
    mayHalt(d, s),
    db' = db.set(d, { ...db.get(d), retired: true }),
    stopped' = true,
    heir' = s,
    gen' = gen, owner' = owner, records' = records, intent' = intent,
    spent' = spent, winner' = winner, basis' = basis,
    archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = (carried or db.get(d).latched), historyKept,
  }
  /// `halt` stops between its two commits: the source is retired and the
  /// authority still shows the old generation as active.
  action haltInterrupted(d: str, s: str): bool = all {
    mayHalt(d, s),
    db' = db.set(d, { ...db.get(d), retired: true }),
    authorityKept, archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  /// `settle`: complete the one outstanding intent of a stopped generation.
  action settle = all {
    stopped,
    intent != "",
    not(archive.keys().contains(records.length())) or archive.get(records.length()) == intent,
    archive' = archive.put(records.length(), intent),
    records' = records.append(intent),
    intent' = "",
    gen' = gen, owner' = owner, stopped' = stopped, heir' = heir,
    spent' = spent, winner' = winner, basis' = basis,
    db' = db, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  /// What a witness checks before it signs the authority's observation: the
  /// archive replays to exactly the retained prefix, and that prefix extends the
  /// witness's cursor ("checkpoint-rollback", "checkpoint-fork").
  def witnessAccepts: bool = archived(records) and startsWith(records, cursor)

  /// A live checkpoint: `challenge`, three `attest` and `certify` while the
  /// generation is active. It moves the cursors and authorizes nothing.
  action certifyLive = all {
    not(stopped),
    witnessAccepts,
    cursor' = records,
    certs' = certs,
    witnessed' = if (startsWith(records, witnessed)) records else witnessed,
    certificateDroppedReceipt' = certificateDroppedReceipt,
    certificateDroppedWitnessed' = certificateDroppedWitnessed,
    released' = released, reserved' = reserved,
    authorityKept, archive' = archive, db' = db, cleared' = cleared, ended' = ended, carried' = carried,
  }
  /// A handoff certificate: the generation is stopped and settled
  /// ("unsettled-authority") and the archive holds no next slot ("stale-primary").
  action certifyHandoff = all {
    stopped,
    intent == "",
    witnessAccepts,
    not(archive.keys().contains(records.length())),
    cursor' = records,
    certs' = certs.union(Set({ gen: gen, prefix: records, heir: heir })),
    witnessed' = if (startsWith(records, witnessed)) records else witnessed,
    certificateDroppedReceipt' = (certificateDroppedReceipt or
      released.exists(x => not(x._1 < records.length() and records[x._1] == x._2))),
    certificateDroppedWitnessed' = (certificateDroppedWitnessed or not(startsWith(records, witnessed))),
    released' = released, reserved' = reserved,
    authorityKept, archive' = archive, db' = db, cleared' = cleared, ended' = ended, carried' = carried,
  }

  /// What `stagePromotion` checks before it writes the target: the certificate
  /// is for the current stop, and the archive replays to exactly its prefix.
  def claimable(c: Cert): bool = and {
    certs.contains(c),
    stopped,
    c.gen == gen,
    c.heir == heir,
    c.prefix == records,
    intent == "",
    archived(c.prefix),
    not(archive.keys().contains(c.prefix.length())),
  }
  pure def candidate(c: Cert, d: str): Db = {
    made: true, writer: c.heir, instance: d, retired: true, frozen: false, latched: false,
    rows: c.prefix, kept: c.prefix.length(), born: c.prefix.length(),
  }
  /// `stagePromotion`: rebuild the prefix in an empty, disabled target and claim
  /// the next generation for it. The claim consumes the stop.
  action stage(c: Cert, d: str): bool = all {
    claimable(c),
    not(db.get(d).made),
    db' = db.set(d, candidate(c, d)),
    gen' = gen + 1,
    owner' = c.heir,
    stopped' = false,
    heir' = "",
    spent' = spent.union(Set(c.heir)),
    winner' = d,
    basis' = c.prefix,
    records' = records, intent' = intent,
    archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }
  /// `stagePromotion` writes its target and does not get the claim: it stopped
  /// before the claim, or another candidate took it ("handoff-consumed"). The
  /// target stays disabled.
  action stageOnly(c: Cert, d: str): bool = all {
    certs.contains(c),
    archived(c.prefix),
    not(db.get(d).made),
    db' = db.set(d, candidate(c, d)),
    authorityKept, archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }
  /// `finishPromotion`: enable the winning instance after reading it back
  /// ("stale-promotion", "wrong-candidate", "damaged-candidate").
  def mayFinish(d: str): bool = and {
    gen > 1,
    not(stopped),
    records == basis,
    db.get(d).made,
    db.get(d).instance == winner,
    db.get(d).writer == owner,
    db.get(d).retired,
    not(db.get(d).frozen),
    db.get(d).rows == records,
    db.get(d).kept == records.length(),
  }
  action finish(d: str): bool = all {
    mayFinish(d),
    db' = db.set(d, { ...db.get(d), retired: false, latched: db.get(d).latched or carried }),
    authorityKept, archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  // Faults. Each one removes one stated assumption.

  /// Without "one trusted primary per binding": a byte copy of a database is
  /// exposed to traffic with the same token. It keeps the binding and the instance.
  action clone(d: str, copy: str): bool = all {
    db.get(d).made,
    not(db.get(copy).made),
    db' = db.set(copy, db.get(d)),
    authorityKept, archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }
  /// Without "one trusted primary per binding": the primary is restored to an
  /// earlier state of its own, with `rows` admissions and `kept` pieces of
  /// evidence. A restore puts every column back, and a database gains rows and
  /// evidence only while it is in service, so the restored database is neither
  /// retired nor frozen. A target put back to the state in which it was staged
  /// would be disabled: that restore is not modelled.
  action primaryRollback(d: str, rows: int, kept: int): bool = all {
    db.get(d).made,
    db.get(d).born <= kept, kept <= rows, rows <= db.get(d).rows.length(), kept <= db.get(d).kept,
    rows < db.get(d).rows.length() or kept < db.get(d).kept,
    db' = db.set(d, {
      ...db.get(d), rows: db.get(d).rows.slice(0, rows), kept: kept, retired: false, frozen: false, latched: false,
    }),
    authorityKept, archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }
  /// Without "durable independent authority state": the authority is restored
  /// to a state with fewer retained rows. Only rows go back: a stop stays.
  action authorityRollback(keep: int): bool = all {
    keep >= 0,
    keep < records.length(),
    records' = records.slice(0, keep),
    intent' = "",
    gen' = gen, owner' = owner, stopped' = stopped, heir' = heir,
    spent' = spent, winner' = winner, basis' = basis,
    archive' = archive, db' = db, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }
  /// The warning of docs/recovery.md: "Never restore its state along with a
  /// ballot database". The authority and the primary, which is the database it
  /// bound, go back together to a state with `keep` retained rows. Only rows go
  /// back here: the stop of the authority and the flags of the database stay.
  action restoreBoth(d: str, keep: int): bool = all {
    d == winner,
    keep >= db.get(d).born,
    keep < records.length(),
    db.get(d).made,
    db.get(d).writer == owner,
    records' = records.slice(0, keep),
    intent' = "",
    db' = db.set(d, {
      ...db.get(d),
      rows: db.get(d).rows.slice(0, keep),
      kept: if (db.get(d).kept < keep) db.get(d).kept else keep,
    }),
    gen' = gen, owner' = owner, stopped' = stopped, heir' = heir,
    spent' = spent, winner' = winner, basis' = basis,
    archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }
  /// Without "uncompromised application paths": a process with database
  /// credentials and the receipt signer calls `sv_box.confirm` and reads the
  /// receipt without the gate. The SQL still refuses a retired poll.
  action directRelease(d: str): bool = all {
    db.get(d).made,
    not(db.get(d).retired),
    db.get(d).kept < db.get(d).rows.length(),
    db' = db.set(d, { ...db.get(d), kept: db.get(d).kept + 1 }),
    released' = released.union(Set((db.get(d).kept, db.get(d).rows[db.get(d).kept]))),
    reserved' = reserved,
    ghostsKept,
    authorityKept, archive' = archive, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried,
  }
  /// Without "independently held witness state": the witnesses lose their cursors.
  action witnessRollback = all {
    cursor' = [],
    certs' = certs,
    authorityKept, archive' = archive, db' = db, cleared' = cleared, ended' = ended, carried' = carried, historyKept,
  }
  /// Without an archive that keeps what it retained: one object is gone.
  action archiveLoss(slot: int): bool = all {
    archive.keys().contains(slot),
    archive' = archive.keys().exclude(Set(slot)).mapBy(k => archive.get(k)),
    authorityKept, db' = db, cleared' = cleared, witnessesKept, ended' = ended, carried' = carried, historyKept,
  }

  pure val SLOTS = 0.to(ROWS.size())
  pure val TASKS: Set[Task] =
    tuples(BINDINGS, DBS, SLOTS, ROWS).map(((t, d, s, r)) => { token: t, home: d, slot: s, row: r })

  action writerAny = {
    nondet t = BINDINGS.oneOf()
    nondet d = DBS.oneOf()
    nondet r = ROWS.oneOf()
    nondet slot = SLOTS.oneOf()
    any { reserve(t, d, r), clear(t, d), confirm(t, d), release(t, d, slot), freeze(t, d) }
  }
  action workerAny = {
    nondet k = TASKS.oneOf()
    any { offer(k), retain(k), retainFound(k.token, k.home) }
  }
  /// The operator can aim `halt` at any database.
  action haltAny = {
    nondet d = DBS.oneOf()
    nondet s = BINDINGS.oneOf()
    any { halt(d, s), haltInterrupted(d, s) }
  }
  action stageAny = {
    nondet c = certs.oneOf()
    nondet d = DBS.oneOf()
    any { stage(c, d), stageOnly(c, d) }
  }
  action finishAny = {
    nondet d = DBS.oneOf()
    finish(d)
  }
  action cloneAny = {
    nondet d = DBS.oneOf()
    nondet copy = DBS.oneOf()
    clone(d, copy)
  }
  action primaryRollbackAny = {
    nondet d = DBS.oneOf()
    nondet rows = SLOTS.oneOf()
    nondet kept = SLOTS.oneOf()
    primaryRollback(d, rows, kept)
  }
  action authorityRollbackAny = {
    nondet keep = SLOTS.oneOf()
    authorityRollback(keep)
  }
  action restoreAny = {
    nondet d = DBS.oneOf()
    nondet keep = SLOTS.oneOf()
    restoreBoth(d, keep)
  }
  action directAny = {
    nondet d = DBS.oneOf()
    directRelease(d)
  }
  action archiveLossAny = {
    nondet slot = SLOTS.oneOf()
    archiveLoss(slot)
  }

  /// The protocol under every stated assumption.
  action step = any {
    writerAny, workerAny, store, haltAny, settle, certifyLive, certifyHandoff, stageAny, finishAny, deadline,
  }
  /// A copy of a primary takes traffic.
  action stepClone = any { step, cloneAny }
  /// The primary is restored to an earlier state.
  action stepPrimaryRollback = any { step, primaryRollbackAny }
  /// The authority loses retained rows.
  action stepAuthorityRollback = any { step, authorityRollbackAny }
  /// A process signs and releases beside the gate.
  action stepDirect = any { step, directAny }
  /// The witnesses lose their cursors and nothing else fails.
  action stepWitnessRollback = any { step, witnessRollback }
  /// The archive loses objects.
  action stepArchiveLoss = any { step, archiveLossAny }
  /// The authority is restored along with the ballot database.
  action stepRestore = any { step, restoreAny }
  /// The same, and the archive loses objects. The witnesses hold their cursors.
  action stepRestoreAndLoss = any { stepRestore, archiveLossAny }
  /// The same, and the witnesses lose their cursors too.
  action stepRestoreUnwitnessed = any { stepRestoreAndLoss, witnessRollback }

  // ---------------------------------------------------------------------------
  // Properties. Those declared `invariant` hold under `step`.

  pure val WRITERS = tuples(BINDINGS, DBS)
  def servers: Set[(str, str)] = WRITERS.filter(w => serving(w._1, w._2))

  /// Compare the historical event with the local flags actually used by reserve.
  invariant cutoffSurvivesHandoff = ended implies servers.forall(w =>
    db.get(w._2).latched and ROWS.forall(r => not(mayReserve(w._1, w._2, r))))

  /// At most one writer generation can release receipts at a time, from one
  /// database, and what it serves is the authority's prefix.
  invariant oneReleasingWriter = and {
    servers.size() <= 1,
    servers.forall(w => w._1 == owner and w._2 == winner and evidence(w._2) == records),
  }

  /// A fenced or stale writer cannot admit, retain or release: every operation
  /// that is enabled belongs to the current, unstopped binding, and every
  /// operation on a database needs that database not retired. The guards above
  /// transcribe the checks in the code, so this mostly protects the model.
  invariant fencedWriterIsIdle = and {
    WRITERS.forall(w => {
      val live = w._1 == owner and not(stopped) and not(db.get(w._2).retired)
      and {
        mayClear(w._1, w._2) implies live,
        mayRetainFound(w._1, w._2) implies live,
        mayConfirm(w._1, w._2) implies live,
        ROWS.forall(r => mayReserve(w._1, w._2, r) implies live),
        SLOTS.forall(slot => mayRelease(w._1, w._2, slot) implies live),
      }
    }),
    TASKS.forall(k => and {
      mayOffer(k) implies (k.token == owner and not(stopped)),
      mayRetain(k) implies (k.token == owner and not(stopped) and not(db.get(k.home).retired)),
    }),
  }

  /// The fence is also in the databases: one that carries an older binding, or
  /// the current binding of a stopped generation, is retired. The SQL functions
  /// refuse a retired poll even when the gate is bypassed.
  invariant staleDatabasesAreRetired = DBS.forall(d =>
    db.get(d).made and (db.get(d).writer != owner or stopped or d != winner) implies db.get(d).retired
  )

  /// A successor starts from a witnessed prefix: every database of a later
  /// binding was built from a handoff certificate that names that binding, and
  /// every certified prefix is a prefix of the authority's records.
  invariant successorStartsFromCertificate = and {
    DBS.forall(d => db.get(d).made and db.get(d).writer != FIRST implies
      certs.exists(c => and {
        c.heir == db.get(d).writer,
        startsWith(db.get(d).rows, c.prefix),
        db.get(d).kept >= c.prefix.length(),
      })
    ),
    certs.forall(c => startsWith(records, c.prefix) and startsWith(witnessed, c.prefix)),
  }

  /// Every receipt a voter holds is in the authority's records at its slot.
  invariant releasedIsRecorded = released.forall(x =>
    x._1 < records.length() and records[x._1] == x._2
  )

  /// The archive holds every row the authority records, so every released one.
  invariant recordsAreArchived = archived(records)

  /// No acknowledged return is lost: a database that serves holds every released
  /// receipt at its slot, before and after any handoff.
  invariant servingKeepsReleased = servers.forall(w => released.forall(x =>
    x._1 < db.get(w._2).kept and db.get(w._2).rows[x._1] == x._2
  ))

  /// No reservation a voter was told about is discarded: it is retained, or it
  /// is still in the database of the current generation.
  invariant reservedIsKept = reserved.forall(r =>
    records.holds(r) or (db.get(winner).writer == owner and db.get(winner).rows.holds(r))
  )

  /// The drain check: a handoff certificate for the current stop covers every
  /// return a voter was told is reserved.
  invariant certificateCoversReservations = certs.forall(c =>
    (stopped and c.gen == gen) implies reserved.forall(r => c.prefix.holds(r))
  )

  /// The witnessed prefix is never dropped: the authority's records extend it.
  invariant witnessedIsKept = startsWith(records, cursor) and cursor == witnessed

  /// No handoff certificate is issued for a prefix that lacks a released receipt
  /// or that does not extend what was witnessed before.
  invariant certificateKeepsReleased = not(certificateDroppedReceipt)
  invariant certificateKeepsWitnessed = not(certificateDroppedWitnessed)

  /// The authority's bookkeeping: one generation per spent binding, and a
  /// stopped generation names an unused successor.
  invariant generationsAreCounted = and {
    gen == spent.size(),
    spent.contains(owner),
    stopped implies (heir != "" and not(spent.contains(heir))),
  }

  /// No return is retained twice, and the row on offer is not already retained.
  invariant retainedOnce = and {
    records.indices().forall(i => records.indices().forall(j => records[i] == records[j] implies i == j)),
    intent == "" or not(records.holds(intent)),
  }

  /// A `halt` lost between its commits can be repeated: while a generation is
  /// active and its database is retired, that database passes every source
  /// check of `halt`. The authority's prefix moves only for a primary that
  /// still serves the slot before it, so it never moves past a retired source.
  invariant sourceNeverStranded = not(stranded)

  /// Reached under `stepClone`: an interrupted `halt` retired the source, and a
  /// worker pointed at the copy then retained its row at the authority. Reached
  /// under `stepAuthorityRollback`: the authority lost a row that the retired
  /// source holds.
  observation sourceStranded = stranded
  /// Reached under `stepClone` and `stepPrimaryRollback`: a voter was told a
  /// return is reserved and no database of the current generation has it.
  observation reservationDiscarded = not(reservedIsKept)
  /// Reached under `stepClone` and `stepPrimaryRollback`: the witnesses signed a
  /// handoff that leaves out a reserved return.
  observation certificateOmitsReservation = not(certificateCoversReservations)
  /// Reached under `stepClone`: two databases serve at once.
  observation twoServers = servers.size() > 1
  /// Reached under `stepClone`: `halt` was aimed at the copy, so the generation
  /// is stopped and its source was never retired. Reached under
  /// `stepPrimaryRollback`: the source was restored after its `halt`.
  observation sourceNotRetired = stopped and not(db.get(winner).retired)
  /// Reached under `stepAuthorityRollback`, `stepRestore` and `stepDirect`: a
  /// voter holds a receipt that the authority does not record.
  observation receiptUnknownToAuthority = not(releasedIsRecorded)
  /// Reached under `stepArchiveLoss`: the archive lacks a recorded row.
  observation recordMissingFromArchive = not(recordsAreArchived)
  /// Reached under `stepRestore`: a serving database lacks a released receipt.
  observation acknowledgedReturnLost = not(servingKeepsReleased)
  /// Reached under `stepRestoreAndLoss`: a handoff certificate without a
  /// released receipt.
  observation certificateDropsReceipt = certificateDroppedReceipt
  /// Reached under `stepRestoreAndLoss`: a worker that started before the
  /// restore offers its row for a later slot after the voter sent it again.
  observation returnRetainedTwice = not(retainedOnce)
  /// Reached under `stepRestoreUnwitnessed`: a handoff certificate that does not
  /// extend the witnessed prefix.
  observation certificateDropsWitnessed = certificateDroppedWitnessed
  /// Reached under `step`: a second generation serves.
  observation handoffCompleted = gen > 1 and servers.size() == 1
}

/// The instance used for simulation and scenario tests: three bindings, three
/// databases and three returns.
module handoff {
  import handoffProtocol(
    BINDINGS = Set("t1", "t2", "t3"),
    FIRST = "t1",
    DBS = Set("d1", "d2", "d3"),
    HOME = "d1",
    ROWS = Set("r1", "r2", "r3")
  ).*

  pure def task(t: str, d: str, slot: int, r: str): Task = { token: t, home: d, slot: slot, row: r }

  /// One return from reservation to evidence on the serving writer.
  run retainOne(t: str, d: str, r: str): bool = reserve(t, d, r)
    .then(clear(t, d)).then(offer(task(t, d, records.length(), r))).then(store)
    .then(retain(task(t, d, records.length(), r))).then(confirm(t, d))
  /// A complete handoff of an idle source to binding `s` in database `target`.
  run handOver(source: str, s: str, target: str): bool =
    halt(source, s).then(certifyHandoff)
      .then(stage({ gen: gen, prefix: records, heir: s }, target)).then(finish(target))

  /// A receipt survives a handoff: the new writer serves the same row at the
  /// same slot, and admits the next return after it.
  run handoffTest = init
    .then(retainOne("t1", "d1", "r1")).then(release("t1", "d1", 0))
    .then(handOver("d1", "t2", "d2"))
    .expect(gen == 2 and owner == "t2" and serving("t2", "d2") and not(serving("t1", "d1")))
    .then(release("t2", "d2", 0)).expect(released == Set((0, "r1")))
    .then(retainOne("t2", "d2", "r2")).expect(records == ["r1", "r2"])

  /// After `halt` the old writer can do nothing, through the gate or beside it.
  run fencedTest = init
    .then(retainOne("t1", "d1", "r1")).then(reserve("t1", "d1", "r2")).then(clear("t1", "d1"))
    .then(offer(task("t1", "d1", 1, "r2")))
    .then(halt("d1", "t2"))
    .expect(not(mayReserve("t1", "d1", "r3")) and not(mayRelease("t1", "d1", 0)))
    .expect(not(mayClear("t1", "d1")) and not(mayConfirm("t1", "d1")))
    .expect(not(mayOffer(task("t1", "d1", 1, "r2"))) and not(mayRetain(task("t1", "d1", 1, "r2"))))
    .expect(not(mayRetainFound("t1", "d1")))
    .then(directRelease("d1").fail())

  /// A pending reservation blocks the halt. The one signed row that the
  /// authority already holds does not, and it must be settled before witnesses sign.
  run drainTest = init
    .then(reserve("t1", "d1", "r1")).expect(not(mayHalt("d1", "t2")))
    .then(clear("t1", "d1")).expect(not(mayHalt("d1", "t2")))
    .then(offer(task("t1", "d1", 0, "r1"))).expect(mayHalt("d1", "t2"))
    .then(halt("d1", "t2"))
    .then(certifyHandoff.fail())

  /// `settle` completes the outstanding row, and the successor starts with it.
  run settleTest = init
    .then(reserve("t1", "d1", "r1")).then(clear("t1", "d1")).then(offer(task("t1", "d1", 0, "r1")))
    .then(halt("d1", "t2"))
    .then(settle).expect(records == ["r1"] and archive.get(0) == "r1" and intent == "")
    .then(certifyHandoff)
    .then(stage({ gen: 1, prefix: ["r1"], heir: "t2" }, "d2")).then(finish("d2"))
    .then(release("t2", "d2", 0)).expect(reservedIsKept and released == Set((0, "r1")))

  /// A lost confirmation: the authority has retained the row and the primary has
  /// not. Nothing is served until the one catch-up is made.
  run lostConfirmTest = init
    .then(reserve("t1", "d1", "r1")).then(clear("t1", "d1")).then(offer(task("t1", "d1", 0, "r1")))
    .then(store).then(retain(task("t1", "d1", 0, "r1")))
    .expect(not(serving("t1", "d1")) and not(mayReserve("t1", "d1", "r2")))
    .then(confirm("t1", "d1"))
    .expect(serving("t1", "d1") and mayRelease("t1", "d1", 0))

  /// Two targets are staged from one certificate. One wins the claim, the other
  /// stays disabled, and only the winner can be finished.
  run competingTargetsTest = init
    .then(retainOne("t1", "d1", "r1")).then(halt("d1", "t2")).then(certifyHandoff)
    .then(stageOnly({ gen: 1, prefix: ["r1"], heir: "t2" }, "d3"))
    .then(stage({ gen: 1, prefix: ["r1"], heir: "t2" }, "d2"))
    .expect(winner == "d2" and db.get("d3").retired and not(mayFinish("d3")))
    .then(finish("d2")).expect(servers == Set(("t2", "d2")))

  /// A certificate cannot be used twice, and a binding cannot be used again.
  run replayTest = init
    .then(retainOne("t1", "d1", "r1")).then(handOver("d1", "t2", "d2"))
    .expect(not(claimable({ gen: 1, prefix: ["r1"], heir: "t2" })))
    .expect(not(mayHalt("d2", "t1")) and not(mayHalt("d2", "t2")) and mayHalt("d2", "t3"))

  /// An interrupted halt of an idle source leaves it disabled and can be repeated.
  run interruptedHaltTest = init
    .then(retainOne("t1", "d1", "r1"))
    .then(haltInterrupted("d1", "t2")).expect(not(stopped) and servers == Set())
    .then(halt("d1", "t2")).expect(stopped)

  /// `halt` stops between its commits while one signed row is in flight. The
  /// source is retired and the authority is still active. The worker's
  /// retention is refused, because its primary no longer serves the slot, and
  /// the authority keeps its prefix and its intent. The same `halt` then
  /// passes, `settle` completes the row, and the successor starts with it.
  /// Before the gate compared the primary, the retention passed here and the
  /// source was stranded: see finding 1 in README.md.
  run lostHaltTest = init
    .then(reserve("t1", "d1", "r1")).then(clear("t1", "d1")).then(offer(task("t1", "d1", 0, "r1")))
    .then(haltInterrupted("d1", "t2"))
    .then(store)
    .expect(not(mayRetain(task("t1", "d1", 0, "r1"))) and not(mayRetainFound("t1", "d1")))
    .expect(not(stopped) and records == [] and intent == "r1")
    .expect(db.get("d1").retired and db.get("d1").rows == ["r1"] and db.get("d1").kept == 0)
    .expect(not(stranded) and servers == Set() and not(mayConfirm("t1", "d1")))
    .expect(mayHalt("d1", "t2"))
    .then(halt("d1", "t2"))
    .expect(stopped and heir == "t2" and records == [] and intent == "r1")
    .then(settle)
    .expect(stopped and records == ["r1"] and intent == "" and archive.get(0) == "r1")
    .then(certifyHandoff)
    .then(stage({ gen: 1, prefix: ["r1"], heir: "t2" }, "d2")).then(finish("d2"))
    .then(release("t2", "d2", 0)).expect(reservedIsKept and released == Set((0, "r1")))

  run cutoffHandoffTest = init
    .then(retainOne("t1", "d1", "r1")).then(deadline)
    .then(haltInterrupted("d1", "t2")).expect(not(carried) and db.get("d1").latched)
    .then(handOver("d1", "t2", "d2")).expect(carried and db.get("d2").latched)
    .then(release("t2", "d2", 0)).expect(not(mayReserve("t2", "d2", "r2")))
    .then(handOver("d2", "t3", "d3")).expect(cutoffSurvivesHandoff and serving("t3", "d3"))

  /// A frozen source cannot hand off to an open replacement.
  run frozenSourceTest = init
    .then(retainOne("t1", "d1", "r1")).then(deadline).then(freeze("t1", "d1"))
    .expect(not(mayHalt("d1", "t2")))

  /// Without one primary per binding. Two copies take different returns at the
  /// same slot. The authority keeps the first row offered, the other copy can
  /// never retain its return, and a handoff of the first copy discards it.
  run cloneTest = init
    .then(clone("d1", "d3")).expect(servers.size() == 2)
    .then(reserve("t1", "d1", "r1")).then(reserve("t1", "d3", "r2"))
    .then(clear("t1", "d1")).then(clear("t1", "d3"))
    .then(offer(task("t1", "d1", 0, "r1"))).then(offer(task("t1", "d3", 0, "r2"))).expect(intent == "r1")
    .then(store).expect(not(mayRetain(task("t1", "d3", 0, "r2"))) and not(mayRetainFound("t1", "d3")))
    .then(retain(task("t1", "d1", 0, "r1"))).then(confirm("t1", "d1"))
    .expect(not(serving("t1", "d3")) and not(mayConfirm("t1", "d3")))
    .then(handOver("d1", "t2", "d2"))
    .expect(reserved.contains("r2") and not(reservedIsKept))
    .expect(servingKeepsReleased and releasedIsRecorded)

  /// Without one primary per binding. A copy of the source holds the row in
  /// flight. After a `halt` lost between its commits the worker pointed at the
  /// source is refused, and a worker pointed at the copy is not: the copy still
  /// serves the slot. The authority moves past the retired source, which `halt`
  /// then refuses. The copy can confirm the row and be halted in its place.
  run cloneStrandsSourceTest = init
    .then(reserve("t1", "d1", "r1")).then(clone("d1", "d3"))
    .then(clear("t1", "d1")).then(offer(task("t1", "d1", 0, "r1"))).then(store)
    .then(haltInterrupted("d1", "t2"))
    .expect(not(mayRetain(task("t1", "d1", 0, "r1"))) and mayRetainFound("t1", "d3"))
    .then(retainFound("t1", "d3"))
    .expect(records == ["r1"] and stranded and not(mayHalt("d1", "t2")) and not(mayHalt("d3", "t2")))
    .then(confirm("t1", "d3"))
    .expect(mayHalt("d3", "t2") and not(mayHalt("d1", "t2")))

  /// `halt` is aimed at a disabled candidate that lost the claim. It carries
  /// the binding of the current writer and another instance, so `halt` answers
  /// "wrong-primary" and nothing changes. Aimed at the source, `halt` waits
  /// for the pending reservation, and the certificate then covers it. Before
  /// `halt` compared the instance it passed here: see finding 2 in README.md.
  run wrongSourceTest = init
    .then(retainOne("t1", "d1", "r1")).then(halt("d1", "t2")).then(certifyHandoff)
    .then(stageOnly({ gen: 1, prefix: ["r1"], heir: "t2" }, "d3"))
    .then(stage({ gen: 1, prefix: ["r1"], heir: "t2" }, "d2")).then(finish("d2"))
    .expect(db.get("d3").writer == owner and db.get("d3").instance != winner)
    .expect(not(mayHalt("d3", "t3")) and mayHalt("d2", "t3"))
    .then(reserve("t2", "d2", "r2"))
    .expect(not(mayHalt("d3", "t3")) and not(mayHalt("d2", "t3")))
    .then(clear("t2", "d2")).then(offer(task("t2", "d2", 1, "r2"))).then(store)
    .then(retain(task("t2", "d2", 1, "r2"))).then(confirm("t2", "d2"))
    .expect(not(mayHalt("d3", "t3")))
    .then(halt("d2", "t3"))
    .expect(stopped and db.get("d2").retired and staleDatabasesAreRetired)
    .then(certifyHandoff)
    .expect(certs.contains({ gen: 2, prefix: ["r1", "r2"], heir: "t3" }))
    .expect(certificateCoversReservations)
    .then(halt("d3", "t3").fail())

  /// The primary is restored to an older snapshot. The gate stops it, the halt
  /// accepts a source that trails the authority, and the successor is rebuilt
  /// from the archive with every receipt. A reservation that was only in the
  /// lost state is gone: the voter held no receipt for it.
  run primaryRollbackTest = init
    .then(retainOne("t1", "d1", "r1")).then(release("t1", "d1", 0)).then(reserve("t1", "d1", "r2"))
    .then(primaryRollback("d1", 0, 0))
    .expect(servers == Set() and not(mayReserve("t1", "d1", "r3")))
    .then(handOver("d1", "t2", "d2"))
    .expect(serving("t2", "d2") and servingKeepsReleased and db.get("d2").rows == ["r1"])
    .expect(not(reservedIsKept))

  /// A restore puts the `retired` flag back with the rows. After a `halt` lost
  /// between its commits the restored source is in service again and one row
  /// behind, and the worker's catch-up applies. After a completed `halt` the
  /// restored source is not retired, and only the stopped authority fences it.
  run restoredSourceTest = init
    .then(retainOne("t1", "d1", "r1")).then(haltInterrupted("d1", "t2"))
    .then(primaryRollback("d1", 1, 0))
    .expect(not(db.get("d1").retired) and not(stranded) and mayConfirm("t1", "d1"))
    .then(confirm("t1", "d1")).expect(serving("t1", "d1"))
    .then(halt("d1", "t2")).expect(staleDatabasesAreRetired)
    .then(primaryRollback("d1", 0, 0))
    .expect(not(staleDatabasesAreRetired) and servers == Set() and not(mayReserve("t1", "d1", "r2")))

  /// A restored source that trails the authority by two rows it still holds
  /// without evidence. The catch-up covers one row and `halt` wants a drained
  /// source, so as it is the source is neither served nor handed off.
  run restoredSourceBehindTest = init
    .then(reserve("t1", "d1", "r1")).then(reserve("t1", "d1", "r2"))
    .then(clear("t1", "d1")).then(offer(task("t1", "d1", 0, "r1"))).then(store)
    .then(retain(task("t1", "d1", 0, "r1"))).then(confirm("t1", "d1"))
    .then(clear("t1", "d1")).then(offer(task("t1", "d1", 1, "r2"))).then(store)
    .then(retain(task("t1", "d1", 1, "r2"))).then(confirm("t1", "d1"))
    .then(primaryRollback("d1", 2, 0))
    .expect(servers == Set() and not(mayConfirm("t1", "d1")) and not(mayRetainFound("t1", "d1")))
    .expect(not(mayHalt("d1", "t2")) and not(stranded))

  /// Without a durable authority. It forgets a retained row. The primary is
  /// then ahead of it, so nothing is served and the halt is refused.
  run authorityRollbackTest = init
    .then(retainOne("t1", "d1", "r1")).then(release("t1", "d1", 0))
    .then(authorityRollback(0))
    .expect(not(releasedIsRecorded))
    .expect(servers == Set() and not(mayHalt("d1", "t2")) and not(mayClear("t1", "d1")))

  /// The same after a `halt` lost between its commits. The source is retired
  /// and holds a row the authority lost, so the repeated `halt` is refused too.
  run authorityRollbackStrandsSourceTest = init
    .then(retainOne("t1", "d1", "r1")).then(haltInterrupted("d1", "t2"))
    .expect(not(stranded) and mayHalt("d1", "t2"))
    .then(authorityRollback(0))
    .expect(stranded and not(mayHalt("d1", "t2")))

  /// Without gated application paths. A receipt is signed and released beside
  /// the gate. The authority and the archive do not have it, and the halt is
  /// refused because the primary leads the authority.
  run directReleaseTest = init
    .then(reserve("t1", "d1", "r1")).then(directRelease("d1"))
    .expect(released == Set((0, "r1")) and not(releasedIsRecorded) and archive.keys() == Set())
    .expect(servers == Set() and not(mayHalt("d1", "t2")))

  /// Without an archive that keeps its objects. The witnesses cannot replay the
  /// prefix, so no certificate is made and no handoff happens.
  run archiveLossTest = init
    .then(retainOne("t1", "d1", "r1")).then(release("t1", "d1", 0))
    .then(archiveLoss(0)).expect(not(recordsAreArchived))
    .then(halt("d1", "t2"))
    .then(certifyHandoff.fail())

  /// The authority is restored along with the ballot database. The gate sees
  /// two stores that agree, so the service runs without a receipt that a voter
  /// holds. The archive still has the row: nothing new can be retained, and no
  /// handoff certificate can be made over the object in the next slot.
  run restoreBothTest = init
    .then(retainOne("t1", "d1", "r1")).then(release("t1", "d1", 0))
    .then(restoreBoth("d1", 0))
    .expect(serving("t1", "d1") and not(servingKeepsReleased))
    .then(reserve("t1", "d1", "r2")).expect(not(mayClear("t1", "d1")))
    .then(restoreBoth("d1", 0).fail())

  run restoreBlocksHandoffTest = init
    .then(retainOne("t1", "d1", "r1")).then(release("t1", "d1", 0))
    .then(restoreBoth("d1", 0)).then(halt("d1", "t2"))
    .then(certifyHandoff.fail())

  /// The archive loses the row as well. A checkpoint had covered it, so the
  /// witnesses refuse the shorter prefix.
  run witnessesRefuseRollbackTest = init
    .then(retainOne("t1", "d1", "r1")).then(release("t1", "d1", 0)).then(certifyLive)
    .then(restoreBoth("d1", 0)).then(archiveLoss(0)).then(halt("d1", "t2"))
    .expect(not(witnessAccepts))
    .then(certifyHandoff.fail())

  /// Expected violation. No checkpoint had covered the row, so the witnesses
  /// sign the shorter prefix and the successor starts without the receipt.
  run uncoveredReceiptLostTest = init
    .then(retainOne("t1", "d1", "r1")).then(release("t1", "d1", 0))
    .then(restoreBoth("d1", 0)).then(archiveLoss(0))
    .then(handOver("d1", "t2", "d2"))
    .expect(serving("t2", "d2") and not(servingKeepsReleased) and not(certificateKeepsReleased))
    .expect(certificateKeepsWitnessed)

  /// Expected violation. A checkpoint had covered the row and the witnesses
  /// lose their cursors. The handoff then drops a witnessed row.
  run witnessedReceiptLostTest = init
    .then(retainOne("t1", "d1", "r1")).then(release("t1", "d1", 0)).then(certifyLive)
    .then(restoreBoth("d1", 0)).then(archiveLoss(0)).then(witnessRollback)
    .then(handOver("d1", "t2", "d2"))
    .expect(serving("t2", "d2") and not(certificateKeepsWitnessed))
}

/// A smaller instance whose reachable states are enumerated: two bindings, two
/// databases and two returns allow one handoff.
module handoffSmall {
  import handoffProtocol(
    BINDINGS = Set("t1", "t2"),
    FIRST = "t1",
    DBS = Set("d1", "d2"),
    HOME = "d1",
    ROWS = Set("r1", "r2")
  ).*
}

/// One handoff with a third database: room for a copy of the primary or for a
/// candidate that loses the claim.
module handoffSpare {
  import handoffProtocol(
    BINDINGS = Set("t1", "t2"),
    FIRST = "t1",
    DBS = Set("d1", "d2", "d3"),
    HOME = "d1",
    ROWS = Set("r1", "r2")
  ).*
}

/// Three bindings and three databases allow two handoffs and a losing
/// candidate. One return keeps the enumeration small.
module handoffTwice {
  import handoffProtocol(
    BINDINGS = Set("t1", "t2", "t3"),
    FIRST = "t1",
    DBS = Set("d1", "d2", "d3"),
    HOME = "d1",
    ROWS = Set("r1")
  ).*
}
