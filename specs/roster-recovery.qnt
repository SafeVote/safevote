// Proposal for review. One independently pinned election reference, two
// registrar keys and two successive roster versions. The signed scope, roster
// digest and challenge are exact values as in rosterApproval. Rotation and
// a change of roster are separately authenticated administrative inputs.
module rosterRecovery {
  import rosterApproval.Offer from "./roster-approval"
  import rosterApproval.bound from "./roster-approval"
  import rosterApproval.a from "./roster-approval"
  import rosterApproval.retry from "./roster-approval"
  import rosterApproval.newer from "./roster-approval"
  import rosterApproval.otherIssuer from "./roster-approval"

  // Revoking key 1 leaves a vacancy. A separately approved successor can
  // be installed just once. Revoking key 2 leaves the role permanently vacant.
  pure def key(term: int): int = if (term == 0) 1 else if (term == 2) 2 else 0
  pure val successor = { ...otherIssuer, id: "d", code: 4, signed: 4,
    policy: { ...otherIssuer.policy, roster: 1 } }
  pure val revised = { ...newer, id: "c", code: 3, signed: 3, challenge: 3,
    policy: { ...newer.policy, issuer: 2 } }
  pure val reused = { ...revised, challenge: a.challenge }
  pure val wrong = { ...revised, signed: a.code }
  type Snapshot = { term: int, revision: int, log: List[Offer] }
  pure val initial = { term: 0, revision: 1, log: [] }
  type Recovery = {
    latest: Snapshot, disk: Snapshot, pending: bool, expired: bool, event: str,
    // Observations only. The bound allows at most two successful decisions.
    audit: List[Offer], highestTerm: int, highestRevision: int,
  }
  var r: Recovery
  action init = r' = { latest: initial, disk: initial, pending: false, expired: false,
    event: "start", audit: [], highestTerm: 0, highestRevision: 1 }
  val refused = { ...r, event: "refused" }
  val current = r.latest == r.disk

  // These decisions and claims serialize at the independent authority.
  // Even a lagging or lost local journal cannot prevent a revocation.
  action change(prior: int): bool =
    r' = if (prior == r.latest.term and prior < 3)
      { ...r, event: "change", latest: { ...r.latest, term: prior + 1 },
        highestTerm: if (r.highestTerm > prior) r.highestTerm else prior + 1 }
      else refused
  action update = all {
    r.latest.revision == 1,
    r' = { ...r, event: "update", latest: { ...r.latest, revision: 2 }, highestRevision: 2 },
  }
  action expire = r' = { ...r, expired: true, event: "expire" }

  // A cached offer may arrive after revocation. Recheck the current key,
  // version, exact reviewed scope and time *at* the decision. Version 1
  // pins roster digest 1 and version 2 pins digest 2, regardless of key.
  pure def approved(x: Offer, c: Snapshot): bool =
    bound(x) and x.policy.election == 1 and x.policy.revision == c.revision and
    x.policy.roster == c.revision
  pure def live(x: Offer, c: Snapshot, weak: str): bool =
    x.policy.issuer == key(c.term) or (weak == "cached" and x.policy.issuer == 1)
  action claim(x: Offer, weak: str): bool = all {
    r.audit.length() < 2,
    val log = r.latest.log
    val fresh = log.indices().forall(i =>
      log[i].code != x.code and log[i].challenge != x.challenge)
    val advances = log.indices().forall(i =>
      log[i].policy.revision < x.policy.revision or
      (weak == "reset" and log[i].policy.issuer != x.policy.issuer))
    r' = if (current and not(r.pending) and not(r.expired) and fresh and advances and
             approved(x, r.latest) and live(x, r.latest, weak))
      { ...r, latest: { ...r.latest, log: log.append(x) }, pending: true,
        audit: r.audit.append(x), event: "claim" }
      else refused,
  }

  // A matching, authenticated copy of the complete evidence is required.
  // A scalar revision or a different challenge at the same revision won't do.
  action copy(evidence: Snapshot): bool =
    r' = if (evidence == r.latest) { ...r, disk: evidence, event: "copy" } else refused
  action restart = r' = { ...r, pending: false, event: "restart" }
  action restore = r' = { ...r, disk: initial, pending: false, event: "restore" }
  // Only the weaker control can lose the matching outside decision too.
  action restoreBoth = all {
    r.disk == initial, not(r.pending),
    r' = { ...r, latest: initial, event: "both" },
  }
  // A committed claim is spent even if its reply is lost. The time limit
  // applies at claim. A live caller still needs the current key and roster
  // before first dispatch. Recovery never reconstructs a pending permission.
  pure def lastOffer(log: List[Offer]): Offer = log[log.length()-1]
  action dispatch(weak: str): bool = {
    val log = r.latest.log
    r' = if (r.pending and current and log.length() > 0 and
             approved(lastOffer(log), r.latest) and live(lastOffer(log), r.latest, weak))
      { ...r, event: "dispatch", pending: false } else refused
  }

  action attempt(weak: str): bool = {
    nondet x = Set(a, retry, newer, successor, revised, reused, wrong, otherIssuer).oneOf()
    nondet prior = Set(0, 1, 2).oneOf()
    any {
      claim(x, weak), change(prior), update, expire, dispatch(weak), restart, restore,
      copy(r.latest), copy(initial), copy({ ...r.latest, log: [retry] }),
      all { weak == "rollback", restoreBoth },
    }
  }
  action step = attempt("")
  action stepCached = attempt("cached")
  action stepReset = attempt("reset")
  action stepRollback = attempt("rollback")

  val used = r.event == "claim" or r.event == "dispatch"
  invariant evidenceKept = r.latest.log == r.audit
  invariant currentKey = used implies lastOffer(r.latest.log).policy.issuer == key(r.highestTerm)
  invariant currentRoster = used implies
    approved(lastOffer(r.latest.log), r.latest) and r.latest.revision == r.highestRevision
  invariant timely = r.event == "claim" implies not(r.expired)
  invariant exactCopy = (r.event == "copy" or r.event == "dispatch") implies current
  invariant currentAtClaim = r.event == "claim" implies
    r.latest == { ...r.disk, log: r.disk.log.append(lastOffer(r.latest.log)) }
  invariant oneUse = r.audit.length() == 2 implies
    r.audit[0].code != r.audit[1].code and r.audit[0].challenge != r.audit[1].challenge
  invariant increasing = r.audit.length() == 2 implies
    r.audit[0].policy.revision < r.audit[1].policy.revision

  observation oldDispatch = r.event == "dispatch" and r.highestTerm == 1
  observation resetFloor = r.audit == [a, successor]
  observation repeatedClaim = r.audit == [a, a]
  observation revivedKey = r.event == "claim" and r.highestTerm == 1 and r.latest.term == 0

  run spent = init.then(claim(a,""))
  run saved = spent.then(copy(r.latest))
  run rotated = saved.then(dispatch("")).then(change(0)).then(change(1)).then(copy(r.latest))
  run advanced = rotated.then(update).then(copy(r.latest))
  run rotationTest = advanced.then(claim(revised,"")).then(copy(r.latest)).then(dispatch(""))
    .expect(r.event == "dispatch" and r.audit == [a, revised])
  run sameRevisionTest = rotated.then(claim(successor,"")).expect(r.event == "refused")
  run sameChallengeTest = advanced.then(claim(reused,"")).expect(r.event == "refused")
  run revokedTest = spent.then(change(0)).then(copy(r.latest)).then(dispatch(""))
    .expect(r.event == "refused" and r.latest.log == [a])
  run recoveredTest = spent.then(restart).then(change(0)).then(change(1)).then(update)
    .then(claim(revised,"")).expect(r.event == "refused").then(copy(r.latest))
    .then(claim(revised,"")).then(copy(r.latest)).then(dispatch(""))
    .expect(r.event == "dispatch" and r.disk.log == [a, revised])
  run staleKeyTest = advanced.then(claim(newer,"")).expect(r.event == "refused")
  run retiredTest = rotated.then(change(2)).then(change(1)).expect(r.event == "refused")
    .then(update).then(copy(r.latest)).then(claim(revised,"")).expect(r.event == "refused")
  run rosterChangedTest = saved.then(update).then(copy(r.latest)).then(dispatch(""))
    .expect(r.event == "refused" and r.latest.log == [a])
  run expiryTest = init.then(expire).then(claim(a,"")).expect(r.event == "refused")
  run committedTest = saved.then(expire).then(dispatch("")).expect(r.event == "dispatch")
  run wrongScopeTest = advanced.then(claim(wrong,"")).expect(r.event == "refused")
  run missingCopyTest = spent.then(dispatch("")).expect(r.event == "refused").then(restart)
    .then(claim(a,"")).expect(r.event == "refused").then(copy(r.latest)).then(dispatch(""))
    .expect(r.event == "refused" and r.disk.log == [a])
  run wrongCopyTest = spent.then(copy({ ...r.latest, log: [retry] }))
    .expect(r.event == "refused" and r.disk == initial)
  run localRollbackTest = saved.then(restore).then(claim(a,"")).expect(r.event == "refused")
    .then(copy(r.latest)).then(claim(a,"")).expect(r.event == "refused" and r.disk.log == [a])
  run restoreRevokedTest = init.then(change(0)).then(copy(r.latest)).then(restore)
    .then(claim(a,"")).expect(r.event == "refused").then(copy(r.latest))
    .then(claim(a,"")).expect(r.event == "refused")
  run cachedTest = saved.then(change(0)).then(copy(r.latest)).then(dispatch("cached"))
    .expect(oldDispatch)
  run resetTest = rotated.then(claim(successor,"reset")).expect(resetFloor)
  run pairedTest = saved.then(restore).then(restoreBoth).then(claim(a,"")).expect(repeatedClaim)
  run pairedKeyTest = init.then(change(0)).then(copy(r.latest)).then(restore)
    .then(restoreBoth).then(claim(a,"")).expect(revivedKey)
}
