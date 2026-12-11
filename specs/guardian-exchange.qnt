// -*- mode: Bluespec; -*-

/// Private ceremony policy for §9.2. Each epoch fixes a definition, all
/// three authenticated commitments and six signed wrapped-share digests.
/// A pair identifies the exact packet under that epoch. Opening abstracts
/// the digest, unwrap and polynomial commitment checks. Finals bind the
/// epoch's guardian record and derived keys. Only a complete ceremony can
/// authorize lock, even when two guardians suffice to decrypt totals.
/// Storage survives a process restart. Transport security, secret custody,
/// cryptography, dispute resolution, concurrent opens and progress are out
/// of scope. The public verifier cannot observe a private opening.
module guardianExchange {
  pure val guardians = Set(1, 2, 3)
  pure val pairs = Set((1,2), (1,3), (2,1), (2,3), (3,1), (3,2))
  pure val none = (0,0)
  type Pair = (int, int)
  type State = {
    epoch: int, pending: Pair, checked: Set[Pair], duplicates: Set[int],
    finals: Set[int], abandoned: bool, locked: bool,
    // Ghost observation: can a signature precede the last required check?
    premature: bool,
  }
  var s: State
  pure def empty(epoch: int): State = {
    epoch: epoch, pending: none, checked: Set(), duplicates: Set(),
    finals: Set(), abandoned: false, locked: false, premature: false,
  }
  action init = s' = empty(1)
  val active = not(s.abandoned) and not(s.locked)
  pure def complete(seen: Set[Pair], recipient: int): bool =
    guardians.forall(i => i == recipient or seen.contains((i, recipient)))

  // Reject a packet for another attempt or a non-scheduled pair. Receipt
  // alone is volatile and supplies no evidence for a final signature.
  action receive(epoch: int, sender: int, recipient: int): bool = {
    val packet = (sender, recipient)
    s' = if (active and s.pending == none and epoch == s.epoch and pairs.contains(packet))
      { ...s, pending: packet } else s
  }
  action openShare(ok: bool, countDuplicates: bool): bool = all {
    active, s.pending != none,
    s' = if (not(ok)) { ...s, pending: none, abandoned: true }
      else { ...s, pending: none, checked: s.checked.union(Set(s.pending)),
        // With three guardians the second copy fills the only missing
        // place in a broken counter that ignores sender identity.
        duplicates: if (countDuplicates and s.checked.contains(s.pending))
          s.duplicates.union(Set(s.pending._2)) else s.duplicates },
  }
  action sign(epoch: int, guardian: int, early: bool): bool = {
    val ready = complete(s.checked, guardian)
    s' = if (active and epoch == s.epoch and guardians.contains(guardian)
        and (ready or s.duplicates.contains(guardian) or early))
      { ...s, finals: s.finals.union(Set(guardian)), premature: s.premature or not(ready) }
      else s
  }
  // Lock consumes the public finals. It cannot repeat their private checks.
  action lock = s' = if (active and s.pending == none and s.finals == guardians)
    { ...s, locked: true } else s
  action restart = s' = { ...s, pending: none }
  action abandon = all { active, s' = { ...s, abandoned: true, pending: none } }
  // A new attempt uses fresh polynomials and transport keys. No successful
  // opening or final from the abandoned attempt can fill a new position.
  action fresh = all { s.abandoned, s.epoch == 1, s' = empty(2) }

  action attempt(countDuplicates: bool, early: bool): bool = any {
    { nondet pair = pairs.oneOf() receive(s.epoch, pair._1, pair._2) },
    openShare(true, countDuplicates), openShare(false, countDuplicates),
    { nondet guardian = guardians.oneOf() sign(s.epoch, guardian, early) },
    lock, restart, abandon, fresh,
  }
  action step = attempt(false, false)
  action stepDuplicates = attempt(true, false)
  action stepEarly = attempt(false, true)

  invariant scheduledOnly = s.checked.subseteq(pairs) and s.finals.subseteq(guardians)
  invariant pendingIsCurrent = s.pending == none or (active and pairs.contains(s.pending))
  invariant abandonedCannotLock = s.abandoned implies not(s.locked)
  invariant allFinalsRequired = s.locked implies s.finals == guardians
  invariant checkedBeforeSigning = not(s.premature)
  invariant lockAfterChecks = s.locked implies s.checked == pairs
  observation duplicateSubstitution = s.locked and s.checked.size() == 5 and s.duplicates.size() == 1
  observation signedWithoutOpening = s.locked and s.checked == Set()

  run completeTest = init
    .then(receive(1,2,1)).then(openShare(true,false))
    .then(receive(1,3,1)).then(openShare(true,false)).then(sign(1,1,false))
    .then(receive(1,1,2)).then(openShare(true,false))
    .then(receive(1,3,2)).then(openShare(true,false)).then(sign(1,2,false))
    .then(lock).expect(not(s.locked))
    .then(receive(1,1,3)).then(openShare(true,false))
    .then(receive(1,2,3)).then(openShare(true,false)).then(sign(1,3,false))
    .then(lock).expect(s.locked and s.checked == pairs and not(s.premature))
  run failedOpeningTest = init
    .then(receive(1,2,1)).then(openShare(true,false))
    .then(receive(1,3,1)).then(openShare(true,false)).then(sign(1,1,false))
    .then(receive(1,1,2)).then(openShare(false,false)).then(restart)
    .then(sign(1,2,false)).then(lock).expect(s.abandoned and not(s.locked) and s.finals == Set(1))
    .then(fresh).then(receive(1,1,2)).then(sign(1,1,false)).expect(s == empty(2))
  run interruptedTest = init.then(receive(1,2,1)).then(openShare(true,false))
    .then(receive(1,3,1)).then(restart).then(sign(1,1,false))
    .expect(s.finals == Set() and s.checked == Set((2,1)))
    .then(receive(1,3,1)).then(openShare(true,false)).then(sign(1,1,false))
    .expect(s.finals == Set(1))
  run duplicateTest = init.then(receive(1,1,1)).expect(s.pending == none)
    .then(receive(1,2,1)).then(openShare(true,false))
    .then(receive(1,2,1)).then(openShare(true,false)).then(sign(1,1,false))
    .expect(s.checked == Set((2,1)) and s.finals == Set())
    .then(abandon).then(fresh).expect(s == empty(2))
  run duplicateLockTest = init
    .then(receive(1,2,1)).then(openShare(true,true))
    .then(receive(1,2,1)).then(openShare(true,true)).then(sign(1,1,false))
    .then(receive(1,1,2)).then(openShare(true,true))
    .then(receive(1,3,2)).then(openShare(true,true)).then(sign(1,2,false))
    .then(receive(1,1,3)).then(openShare(true,true))
    .then(receive(1,2,3)).then(openShare(true,true)).then(sign(1,3,false))
    .then(lock).expect(duplicateSubstitution)
  run earlyLockTest = init.then(sign(1,1,true)).then(sign(1,2,true))
    .then(sign(1,3,true)).then(lock).expect(signedWithoutOpening)
}
