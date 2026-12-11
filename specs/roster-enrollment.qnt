// Rehearsal of rosterEnrollmentClaim. Two independently reviewed stages
// under one fixed account. Each offer denotes the entire signed evidence
// and challenge. Releasing the four enrollment messages is one decision.
// Unlike the abstract copy in rosterRecovery, inspection cannot repair a gap.
module rosterEnrollment {
  import rosterApproval.Offer from "./roster-approval"
  import rosterApproval.a from "./roster-approval"
  import rosterApproval.newer from "./roster-approval"
  import rosterApproval.retry from "./roster-approval"
  import rosterRecovery.Snapshot from "./roster-recovery"
  import rosterRecovery.initial from "./roster-recovery"
  import rosterRecovery.approved from "./roster-recovery"
  import rosterRecovery.key from "./roster-recovery"

  type Enrollment = {
    authority: Snapshot, journal: List[Offer], caller: int, event: str,
    // Observations only. A crash discards the only caller able to release.
    abandoned: Set[int], released: List[int],
  }
  var e: Enrollment
  action init = e' = { authority: initial, journal: [], caller: 0, event: "start",
    abandoned: Set(), released: [] }
  val denied = { ...e, event: "denied" }
  val aligned = e.journal == e.authority.log
  val attempted = if (e.caller == 1) a else newer
  def authorized(x: Offer): bool =
    approved(x, e.authority) and key(e.authority.term) == x.policy.issuer

  // The local writer lock spans the independent claim and the later local
  // commit. Withdrawal and a roster correction serialize at the other store.
  action spend(x: Offer, reverse: bool): bool = {
    val log = e.authority.log
    val fresh = log.indices().forall(i => log[i].code != x.code and
      log[i].challenge != x.challenge and log[i].policy.revision < x.policy.revision)
    e' = if (e.caller == 0 and aligned and authorized(x) and fresh)
      { ...e, event: "first", caller: x.code,
        authority: if (reverse) e.authority else { ...e.authority, log: log.append(x) },
        journal: if (reverse) e.journal.append(x) else e.journal }
      else denied
  }
  action complete(reverse: bool): bool = all {
    e.caller != 0, not(aligned),
    e' = if (reverse and not(authorized(attempted))) denied else
      { ...e, event: "second",
        authority: if (reverse) { ...e.authority, log: e.journal } else e.authority,
        journal: if (reverse) e.journal else e.authority.log },
  }
  action release(early: bool): bool =
    e' = if (e.caller != 0 and (aligned or early) and authorized(attempted))
      { ...e, released: e.released.append(e.caller), event: "release", caller: 0 }
      else denied
  action withdraw = all {
    e.authority.term == 0,
    e' = { ...e, authority: { ...e.authority, term: 1 }, event: "withdraw" },
  }
  action correct = all {
    e.authority.revision == 1,
    e' = { ...e, authority: { ...e.authority, revision: 2 }, event: "correct" },
  }
  // A stopped caller cannot be reconstructed from a matching journal.
  action interrupt(restore: bool): bool =
    e' = { ...e, caller: 0, journal: if (restore) [] else e.journal,
      abandoned: if (e.caller == 0 or e.journal.length() > e.authority.log.length())
        e.abandoned else e.abandoned.union(Set(e.caller)),
      event: if (restore) "restore" else "restart" }
  action auditCopy(evidence: List[Offer]): bool =
    e' = if (aligned and evidence == e.journal) { ...e, event: "matched" } else denied

  action exercise(reverse: bool, early: bool): bool = any {
    spend(a,reverse), spend(newer,reverse), complete(reverse), release(early),
    withdraw, correct, interrupt(false), interrupt(true), auditCopy(e.journal), auditCopy([retry]),
  }
  action step = exercise(false,false)
  action stepLocalFirst = exercise(true,false)
  action stepEarly = exercise(false,true)

  invariant independentFirst = e.journal == e.authority.log.slice(0,e.journal.length())
  invariant bothBeforeDispatch = e.event == "release" implies aligned
  invariant currentDispatch = e.event == "release" implies
    authorized(if (e.released[e.released.length()-1] == 1) a else newer)
  invariant exactInspection = e.event == "matched" implies aligned
  invariant noReissue = e.released.indices().forall(i =>
    not(e.abandoned.contains(e.released[i])) and
    e.released.indices().forall(j => i == j or e.released[i] != e.released[j]))
  observation orphanedLocal = e.event == "restart" and e.journal == [a] and e.authority.log == []
  observation unrecordedDispatch = e.event == "release" and e.journal == []

  run started = init.then(spend(a,false))
  run recorded = started.then(complete(false))
  run interruptedBeforeTest = started.then(interrupt(false)).then(auditCopy(e.journal))
    .expect(e.event == "denied").then(correct).then(spend(newer,false))
    .expect(e.event == "denied" and e.authority.log == [a] and e.journal == [])
  run interruptedAfterTest = recorded.then(interrupt(false)).then(auditCopy(e.journal))
    .expect(e.event == "matched").then(release(false)).expect(e.event == "denied")
    .then(spend(a,false)).expect(e.event == "denied" and e.released == [])
  run withdrawnTest = recorded.then(withdraw).then(release(false))
    .expect(e.event == "denied" and aligned)
  run lostDeviceTest = recorded.then(release(false)).then(interrupt(false)).then(auditCopy(e.journal))
    .then(spend(a,false)).expect(e.event == "denied").then(correct)
    .then(spend(newer,false)).then(complete(false)).then(release(false))
    .expect(e.released == [1,2] and e.journal == [a,newer])
  run staleLocalTest = recorded.then(interrupt(true)).then(auditCopy(e.journal))
    .expect(e.event == "denied" and e.journal == [] and e.authority.log == [a])
  run changedEvidenceTest = recorded.then(interrupt(false)).then(auditCopy([retry]))
    .expect(e.event == "denied" and e.journal == [a])
  run localFirstTest = init.then(spend(a,true)).then(interrupt(false)).expect(orphanedLocal)
  run earlyDispatchTest = started.then(release(true)).expect(unrecordedDispatch)
}
