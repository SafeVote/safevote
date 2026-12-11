// Model only. One stopped, reachable primary, one approved transfer A/0 to
// B/1. The independent authority and the latest signer checkpoint survive.
// Pins, signed frozen history, high clock, reservation and close IDs, completed
// stages through guardians, key and counts request are fixed. No reservation
// is pending. At serial 16, k of n rows have been acknowledged, with no
// compaction. Hashes abstract exact bytes. All work except a possible unresolved
// signer grant has stopped. No discovery of other primaries or key replicas.
//
// Each write below is separately durable. A restart can supply one wrong
// local copy, or the original evidence again. Checkpoint identity includes
// the signer instance, revision and digest, even for the same public key.
// Opening the writer gate and using a retained capability are separate acts.
module frozenCountHandoff {
  type Writer = A | B
  type Gate = Original | Paused | Successor
  type Signer = Generation0 | Draining | Fenced | Generation1
  type Evidence = Exact | WrongSigner | OldCheckpoint | Unavailable | LostSlot | ShortRows | ForkAt(int)
  type Event = Quiet | Refused | Changed | Retry | UsedA | UsedB
  type State = {
    running: bool, evidence: Evidence, unresolved: bool, signer: Signer,
    reservation: Gate, authorized: bool, ledger: Writer, primary: Writer,
    event: Event, k: int, n: int,
  }
  var s: State
  action start(k: int, n: int): bool = s' = {
    k: k, n: n,
    running: true, evidence: Exact, unresolved: false, signer: Generation0,
    reservation: Original, authorized: false, ledger: A, primary: A, event: Quiet,
  }

  // The independent checkpoint fixes k. The authenticated request fixes n.
  // Explore both endpoints too: neither can start a partial-count transfer.
  action init = {
    nondet n = 1.to(4).oneOf()
    nondet k = 0.to(n).oneOf()
    start(k, n)
  }
  val partial = 0 < s.k and s.k < s.n
  val confirmed = ["first", "second", "third", "fourth"].slice(0, s.k)
  val rows = match s.evidence {
    | ShortRows => confirmed.slice(0, s.k - 1)
    | ForkAt(i) => confirmed.replaceAt(i, "rival")
    | _ => confirmed
  }
  val trusted = s.evidence != WrongSigner and s.evidence != OldCheckpoint and s.evidence != Unavailable
  val intact = trusted and s.evidence != LostSlot
  val refused = { ...s, event: Refused }
  val retry = { ...s, event: Retry }

  // An unresolved grant cannot be cleared by a restart. A fence still
  // stops new dispatch, but nobody can certify that the key has drained.
  action loseGrant = all {
    s.running, s.k < s.n, s.signer == Generation0, not(s.unresolved), s.evidence == Exact,
    s' = { ...s, unresolved: true, event: Quiet },
  }
  action beginDrain(anyCount: bool): bool = all {
    s.running, s.signer == Generation0,
    s' = if (trusted and (partial or anyCount)) { ...s, signer: Draining, event: Changed } else refused,
  }
  action drain = beginDrain(false)
  action confirmFence = all {
    s.running, s.signer == Draining,
    s' = if (trusted and not(s.unresolved)) { ...s, signer: Fenced, event: Changed }
      else refused,
  }
  action fenceReservation = all {
    s.running, s.signer == Fenced, s.reservation == Original,
    s' = if (trusted) { ...s, reservation: Paused, event: Changed } else refused,
  }
  // The outside decision names the two logins and binds the exact evidence.
  // Each subsequent step rechecks it, including after an ambiguous commit.
  def matches(headOnly: bool): bool = intact and (headOnly or rows == confirmed)
  action authorize(headOnly: bool): bool = all {
    s.running, s.reservation == Paused, s.signer == Fenced,
    s' = if (not(matches(headOnly))) refused else if (s.authorized) retry
      else { ...s, authorized: true, event: Changed },
  }
  action rebind(headOnly: bool): bool = all {
    s.running, s.authorized, s.reservation == Paused,
    s' = if (not(matches(headOnly))) refused else if (s.ledger == B) retry
      else { ...s, ledger: B, event: Changed },
  }
  // The owner moves all rows and tombstones A in one primary transaction.
  action move(headOnly: bool): bool = all {
    s.running, s.ledger == B, s.reservation == Paused,
    s' = if (not(matches(headOnly))) refused else if (s.primary == B) retry
      else { ...s, primary: B, event: Changed },
  }
  action promote(headOnly: bool): bool = all {
    s.running, s.primary == B, s.reservation == Paused,
    s' = if (not(matches(headOnly))) refused else if (s.signer == Generation1) retry
      else { ...s, signer: Generation1, event: Changed },
  }
  action activate(early: bool, headOnly: bool): bool = all {
    s.running, s.primary == B,
    s' = if (not(matches(headOnly)) or (s.signer != Generation1 and not(early))) refused
      else if (s.reservation == Successor) retry
      else { ...s, reservation: Successor, event: Changed },
  }
  // A stale pipe can survive the stop. A new request or cached reply needs
  // the current writer everywhere, even after a successful activation.
  action use(writer: Writer, headOnly: bool): bool = all {
    s.running,
    val permitted = if (writer == A) s.reservation == Original and s.signer == Generation0
      else s.reservation == Successor and s.signer == Generation1
    s' = if (permitted and s.primary == writer and s.ledger == writer and
      not(s.unresolved) and matches(headOnly))
      { ...s, event: if (writer == A) UsedA else UsedB }
      else refused,
  }
  action crash = all { s.running, s' = { ...s, running: false, event: Quiet } }
  action restart(evidence: Evidence): bool = all {
    not(s.running), s' = { ...s, running: true, evidence: evidence, event: Quiet },
  }
  action transitions(early: bool, headOnly: bool, anyCount: bool): bool = any {
    loseGrant, beginDrain(anyCount), confirmFence, fenceReservation, authorize(headOnly),
    rebind(headOnly), move(headOnly), promote(headOnly), activate(early, headOnly),
    use(A, headOnly), use(B, headOnly), crash,
    nondet evidence = Set(Exact, WrongSigner, OldCheckpoint, Unavailable)
      .union(if (s.k > 0) Set(LostSlot, ShortRows) else Set())
      .union(0.to(s.k - 1).map(i => ForkAt(i))).oneOf()
    restart(evidence),
  }
  action step = transitions(false, false, false)
  action stepEarly = transitions(true, false, false)
  action stepHeadOnly = transitions(false, true, false)
  action stepAnyCount = transitions(false, false, true)

  invariant partialOnly = s.signer != Generation0 implies 0 < s.k and s.k < s.n

  invariant oneWriter = and {
    s.event == UsedA implies s.signer == Generation0 and s.primary == A and
      s.ledger == A and s.reservation == Original and not(s.authorized),
    s.event == UsedB implies s.signer == Generation1 and s.primary == B and
      s.ledger == B and s.reservation == Successor and s.authorized,
  }
  invariant fenceBeforeMove = and {
    s.authorized implies s.reservation != Original and not(s.unresolved) and
      (s.signer == Fenced or s.signer == Generation1),
    (s.ledger == B or s.primary == B or s.signer == Generation1) implies s.authorized,
    s.primary == B implies s.ledger == B,
  }
  val accepted = s.event != Quiet and s.event != Refused
  invariant currentSigner = accepted implies trusted
  // A stopped process can encounter a stale image. Check on authorization,
  // move, activation and every use, including a retry of a completed write.
  invariant exactPrefix = (accepted and (s.authorized or s.event == UsedA)) implies
    rows == confirmed and s.evidence != LostSlot
  invariant activationLast = s.reservation == Successor implies
    s.signer == Generation1 and s.ledger == B and s.primary == B
  val earlyActivation = s.reservation == Successor and s.signer == Fenced
  val transferred = s.event == Changed and s.primary == B and s.signer == Fenced and
    s.reservation == Paused
  val forkTransferred = transferred and s.k == 2 and s.n == 3 and s.evidence == ForkAt(0)
  val middleTransferred = transferred and s.k == 3 and s.n == 4 and s.evidence == ForkAt(1)
  val emptyApproved = s.authorized and s.k == 0
  val completeApproved = s.authorized and s.k == s.n

  action stoppedAt(k: int, n: int): bool = start(k, n).then(drain).then(confirmFence).then(fenceReservation)
  action stopped = stoppedAt(2, 3)
  action approved = stopped.then(authorize(false))
  action moved = approved.then(rebind(false)).then(move(false))
  action active = moved.then(promote(false)).then(activate(false, false))
  run interruptionTest = start(2, 3).then(drain).then(crash).then(restart(Exact)).then(confirmFence)
    .then(crash).then(restart(Exact)).then(fenceReservation).then(crash).then(restart(Exact))
    .then(authorize(false)).then(crash).then(restart(Exact)).then(authorize(false))
    .expect(s.event == Retry).then(rebind(false)).then(crash).then(restart(Exact))
    .then(rebind(false)).expect(s.event == Retry).then(move(false)).then(crash)
    .then(restart(Exact)).then(move(false)).expect(s.event == Retry)
    .then(promote(false)).then(crash).then(restart(Exact)).then(promote(false))
    .expect(s.event == Retry).then(activate(false, false)).then(crash).then(restart(Exact))
    .then(activate(false, false)).expect(s.event == Retry).then(use(B, false))
    .expect(s.event == UsedB and rows == confirmed)
  run staleCapabilityTest = active.then(use(A, false)).expect(s.event == Refused)
    .then(use(B, false)).expect(s.event == UsedB and rows == confirmed)
  run unresolvedTest = start(2, 3).then(loseGrant).then(drain).then(crash).then(restart(Exact))
    .then(confirmFence).expect(s.event == Refused and s.signer == Draining)
  run wrongSignerTest = approved.then(crash).then(restart(WrongSigner))
    .then(rebind(false)).expect(s.event == Refused and s.ledger == A)
  run oldCheckpointTest = moved.then(crash).then(restart(OldCheckpoint))
    .then(promote(false)).expect(s.event == Refused and s.signer == Fenced)
  run unavailableTest = moved.then(promote(false)).then(crash).then(restart(Unavailable))
    .then(activate(false, false)).expect(s.event == Refused and s.reservation == Paused)
  run missingSlotTest = stopped.then(crash).then(restart(LostSlot))
    .then(authorize(false)).expect(s.event == Refused and not(s.authorized))
  run shortPrefixTest = active.then(crash).then(restart(ShortRows))
    .then(use(B, false)).expect(s.event == Refused).then(crash).then(restart(Exact))
    .then(use(B, false)).expect(s.event == UsedB and rows == confirmed)
  run forkTest = approved.then(rebind(false)).then(crash).then(restart(ForkAt(0)))
    .then(move(false)).expect(s.event == Refused and s.primary == A)
  run earlyTest = moved.then(activate(false, false)).expect(s.event == Refused)
    .then(activate(true, false)).expect(earlyActivation)
  run headOnlyTest = approved.then(rebind(false)).then(crash).then(restart(ForkAt(0)))
    .then(move(true)).expect(forkTransferred)

  run firstSlotTest = stoppedAt(1, 2).then(authorize(false)).then(rebind(false))
    .then(move(false)).then(promote(false)).then(activate(false, false))
    .then(use(B, false)).expect(s.event == UsedB and rows == ["first"])
  run moreRemainingTest = stoppedAt(1, 4).then(authorize(false)).then(rebind(false))
    .then(crash).then(restart(ShortRows)).then(move(false)).expect(s.event == Refused)
    .then(crash).then(restart(Exact)).then(move(false)).then(promote(false))
    .then(activate(false, false)).then(use(B, false)).expect(s.event == UsedB and s.n - s.k == 3)
  run middleForkTest = stoppedAt(3, 4).then(authorize(false)).then(rebind(false))
    .then(crash).then(restart(ForkAt(1))).expect(rows == ["first", "rival", "third"])
    .then(move(false)).expect(s.event == Refused and s.primary == A)
    .then(move(true)).expect(middleTransferred)
  run emptyTest = start(0, 2).then(drain).expect(s.event == Refused and s.signer == Generation0)
    .then(beginDrain(true)).then(confirmFence).then(fenceReservation)
    .then(authorize(false)).expect(emptyApproved)
  run fullTest = start(4, 4).then(drain).expect(s.event == Refused and s.signer == Generation0)
    .then(beginDrain(true)).then(confirmFence).then(fenceReservation)
    .then(authorize(false)).expect(completeApproved)
}

// Proposed recovery only. The old database disappears just before or after
// the owner transaction. In both cases the ledger already names B, the
// signer is fenced and reservations are paused. The old owner is a ghost:
// no recovery decision can read it. Only an attempted use on return can.
//
// One separately authorized destination, one frozen head and two of three
// rows. The independent authority knows the exact stopped admission slots
// and acknowledged close journal, in addition to the retained frozen history.
// A storage fence permanently disables the original database, including for
// B. Fencing just the old writer A does not provide that guarantee.
module frozenPrimaryLoss {
  import frozenCountHandoff.*

  type Image = Missing | Complete | MissingAdmission | ChangedGuardian | OtherSite
  var db: {
    lost: bool, owner: Writer, isolated: bool, approvedSite: bool, image: Image,
    installed: bool, usedHere: bool, usedThere: bool,
  }
  action initLoss = all {
    start(2, 3),
    db' = { lost: false, owner: A, isolated: false, approvedSite: false, image: Missing,
      installed: false, usedHere: false, usedThere: false },
  }
  action losePrimary = all {
    not(db.lost), s.ledger == B, s.reservation == Paused, s.signer == Fenced,
    db' = { ...db, lost: true, owner: s.primary }, s' = { ...s, event: Quiet },
  }
  action isolate = all {
    db.lost, db' = { ...db, isolated: true }, s' = { ...s, event: Quiet },
  }
  // Reopening can give a different backup even after authorization or
  // installation. The outside decision and signer checkpoint do not roll back.
  action reopen(image: Image, evidence: Evidence): bool = all {
    db.lost, restart(evidence), db' = { ...db, image: image },
  }
  def ready(weak: str): bool = and {
    db.isolated or weak == "writer", matches(false),
    db.image == Complete or
      (weak == "head" and Set(MissingAdmission, ChangedGuardian).contains(db.image)),
  }
  // This decision names the replacement site. The original authorization
  // covered a move within the missing database and cannot substitute for it.
  action approveSite(weak: str): bool = all {
    db.lost, s.running, not(db.installed),
    if (ready(weak)) all { db' = { ...db, approvedSite: true }, s' = { ...s, event: Changed } }
    else all { db' = db, s' = refused },
  }
  action install(weak: str): bool = all {
    db.lost, s.running, not(db.installed),
    if (db.approvedSite and ready(weak)) all {
      db' = { ...db, installed: true }, s' = { ...s, primary: B, event: Changed },
    } else all { db' = db, s' = refused },
  }
  action proceed(weak: str): bool = all {
    db.installed, s.running,
    if (not(ready(weak))) all { db' = db, s' = refused }
    else if (s.signer == Fenced) all { promote(false), db' = db }
    else if (s.reservation == Paused) all { activate(false, false), db' = db }
    else all { use(B, false), db' = { ...db, usedHere: true } },
  }
  // Original storage comes back with its actual last owner. Can a request
  // under the same B/1 capability also pass there after using the new site?
  action returnOriginal = all {
    s.running, db.usedHere, s' = { ...s, event: Quiet },
    db' = { ...db, usedThere: db.usedThere or (not(db.isolated) and db.owner == B and
      s.reservation == Successor and s.signer == Generation1 and matches(false)) },
  }
  action recovery(weak: str): bool = any {
    all { not(db.lost), db' = db, any {
      drain, confirmFence, fenceReservation, authorize(false), rebind(false), move(false),
    } },
    losePrimary, isolate, approveSite(weak), install(weak), proceed(weak), returnOriginal,
    all { db.lost, db' = db, crash },
    { nondet image = Set(Missing, Complete, MissingAdmission, ChangedGuardian, OtherSite).oneOf()
      nondet evidence = Set(Exact, OldCheckpoint, Unavailable, ForkAt(0)).oneOf()
      reopen(image, evidence) },
  }
  action stepLoss = recovery("")
  action stepWriterOnly = recovery("writer")
  action stepFrozenHead = recovery("head")

  invariant separateDecision = db.installed implies db.approvedSite
  invariant isolatedBeforeApproval = db.approvedSite implies db.isolated
  invariant oneDatabase = not(db.usedThere)
  invariant exactRestore = db.lost and accepted implies db.image == Complete
  observation bothDatabasesUsed = db.usedHere and db.usedThere
  observation admissionLost = s.event == UsedB and db.image == MissingAdmission
  observation guardianChanged = s.event == UsedB and db.image == ChangedGuardian

  run lossRebound = initLoss.then(all { drain, db' = db }).then(all { confirmFence, db' = db })
    .then(all { fenceReservation, db' = db }).then(all { authorize(false), db' = db })
    .then(all { rebind(false), db' = db })
  run lossBefore = lossRebound.then(losePrimary)
  run lossAfter = lossRebound.then(all { move(false), db' = db }).then(losePrimary)
  action stop = all { crash, db' = db }
  action exactCopy = stop.then(reopen(Complete, Exact))
  action finishMove(weak: str): bool = proceed(weak).then(proceed(weak)).then(proceed(weak))
  action resumeCount(weak: str): bool = approveSite(weak).then(install(weak)).then(finishMove(weak))
  run lossBeforeTest = lossBefore.then(exactCopy).then(approveSite(""))
    .expect(s.event == Refused).then(isolate).then(install("")).expect(not(db.installed))
    .then(resumeCount("")).expect(s.event == UsedB and rows == ["first", "second"])
  run lossAfterTest = lossAfter.then(isolate).then(exactCopy).then(approveSite(""))
    .then(exactCopy).then(install("")).then(exactCopy).then(finishMove(""))
    .expect(s.event == UsedB).then(returnOriginal).expect(db.usedHere and not(db.usedThere))
  run lossSlotTest = lossAfter.then(isolate).then(stop).then(reopen(MissingAdmission, Exact))
    .then(approveSite("")).expect(s.event == Refused and not(db.approvedSite))
  run lossChangedTest = lossBefore.then(isolate).then(exactCopy).then(approveSite(""))
    .then(stop).then(reopen(ChangedGuardian, Exact)).then(install(""))
    .expect(s.event == Refused and not(db.installed))
  run lossSiteTest = lossBefore.then(isolate).then(exactCopy).then(approveSite(""))
    .then(stop).then(reopen(OtherSite, Exact)).then(install(""))
    .expect(s.event == Refused and not(db.installed))
  run lossCheckpointTest = lossBefore.then(isolate).then(exactCopy).then(approveSite(""))
    .then(install("")).then(stop).then(reopen(Complete, OldCheckpoint))
    .then(proceed("")).expect(s.event == Refused and s.signer == Fenced)
  run lossRecheckTest = lossAfter.then(isolate).then(exactCopy).then(resumeCount(""))
    .then(stop).then(reopen(Complete, ForkAt(0))).then(proceed("")).expect(s.event == Refused)
    .then(exactCopy).then(proceed("")).expect(s.event == UsedB)
  run lossWriterOnlyTest = lossAfter.then(exactCopy).then(resumeCount("writer"))
    .then(returnOriginal).expect(bothDatabasesUsed)
  run lossHeadTest = lossBefore.then(isolate).then(stop).then(reopen(MissingAdmission, Exact))
    .then(resumeCount("head")).expect(admissionLost)
  run lossGuardianTest = lossAfter.then(isolate).then(exactCopy).then(approveSite("head"))
    .then(stop).then(reopen(ChangedGuardian, Exact)).then(install("head"))
    .then(finishMove("head")).expect(guardianChanged)
}
