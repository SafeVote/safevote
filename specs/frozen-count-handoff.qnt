// Model only. One stopped, reachable primary, one approved transfer A/0 to
// B/1. The independent authority and the latest signer checkpoint survive.
// Pins, signed frozen history, high clock, reservation and close IDs, completed
// stages through guardians, key and counts request are fixed. No reservation
// is pending. At serial 16 two of three rows have been acknowledged. Their
// hashes abstract exact bytes. All external work except a possible unresolved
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
  type Evidence = Exact | WrongSigner | OldCheckpoint | Unavailable | LostSlot | ShortRows | ForkRows
  type Event = Quiet | Refused | Changed | Retry | UsedA | UsedB
  type State = {
    running: bool, evidence: Evidence, unresolved: bool, signer: Signer,
    reservation: Gate, authorized: bool, ledger: Writer, primary: Writer,
    event: Event,
  }
  var s: State
  action init = s' = {
    running: true, evidence: Exact, unresolved: false, signer: Generation0,
    reservation: Original, authorized: false, ledger: A, primary: A, event: Quiet,
  }

  pure val confirmed = ["first", "second"]
  val rows = if (s.evidence == ShortRows) ["first"]
    else if (s.evidence == ForkRows) ["rival", "second"] else confirmed
  val trusted = s.evidence != WrongSigner and s.evidence != OldCheckpoint and s.evidence != Unavailable
  val intact = trusted and s.evidence != LostSlot
  val refused = { ...s, event: Refused }
  val retry = { ...s, event: Retry }

  // An unresolved grant cannot be cleared by a restart. A fence still
  // stops new dispatch, but nobody can certify that the key has drained.
  action loseGrant = all {
    s.running, s.signer == Generation0, not(s.unresolved), s.evidence == Exact,
    s' = { ...s, unresolved: true, event: Quiet },
  }
  action drain = all {
    s.running, s.signer == Generation0,
    s' = if (trusted) { ...s, signer: Draining, event: Changed } else refused,
  }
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
  action transitions(early: bool, headOnly: bool): bool = any {
    loseGrant, drain, confirmFence, fenceReservation, authorize(headOnly),
    rebind(headOnly), move(headOnly), promote(headOnly), activate(early, headOnly),
    use(A, headOnly), use(B, headOnly), crash,
    nondet evidence = Set(Exact, WrongSigner, OldCheckpoint, Unavailable, LostSlot, ShortRows, ForkRows).oneOf()
    restart(evidence),
  }
  action step = transitions(false, false)
  action stepEarly = transitions(true, false)
  action stepHeadOnly = transitions(false, true)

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
  val forkTransferred = s.event == Changed and s.primary == B and s.signer == Fenced and
    s.reservation == Paused and s.evidence == ForkRows

  action stopped = init.then(drain).then(confirmFence).then(fenceReservation)
  action approved = stopped.then(authorize(false))
  action moved = approved.then(rebind(false)).then(move(false))
  action active = moved.then(promote(false)).then(activate(false, false))
  run interruptionTest = init.then(drain).then(crash).then(restart(Exact)).then(confirmFence)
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
  run unresolvedTest = init.then(loseGrant).then(drain).then(crash).then(restart(Exact))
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
  run forkTest = approved.then(rebind(false)).then(crash).then(restart(ForkRows))
    .then(move(false)).expect(s.event == Refused and s.primary == A)
  run earlyTest = moved.then(activate(false, false)).expect(s.event == Refused)
    .then(activate(true, false)).expect(earlyActivation)
  run headOnlyTest = approved.then(rebind(false)).then(crash).then(restart(ForkRows))
    .then(move(true)).expect(forkTransferred)
}
