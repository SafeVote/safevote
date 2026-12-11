// Signed enrollment claim at the local SQLite writer lock. Two callers have
// already seen approved rows and can hold grants verified against an empty
// journal. They may acquire the lock in either order, before or after expiry.
// Each code stands for the exact enrollment scope. A nonempty signature label
// authenticates that scope under the caller's proposed policy. An offer stored
// in the journal denotes the exact statement, signature and challenge together.
// Abstracts cryptography, names, clock sampling and storage. Assumes a current
// journal. No recovery from replacing the entire database is modeled.
module rosterApproval {
  type Policy = { issuer: int, election: int, roster: int, revision: int }
  type Offer = { id: str, code: int, policy: Policy, signed: int, challenge: int }
  pure val pinned = { issuer: 1, election: 1, roster: 1, revision: 1 }
  pure val a = { id: "a", code: 1, policy: pinned, signed: 1, challenge: 1 }
  pure val retry = { ...a, challenge: 2 }
  pure val alias = { ...retry, id: "alias" }
  pure val peer = { id: "b", code: 2, policy: { ...pinned, roster: 2 }, signed: 2, challenge: 2 }
  pure val newer = { ...peer, policy: { ...peer.policy, revision: 2 } }
  pure val independent = { ...peer, policy: { ...peer.policy, election: 2 } }
  pure val otherIssuer = { ...peer, policy: { ...peer.policy, issuer: 2 } }
  pure val changed = { ...retry, policy: peer.policy }
  pure val omitted = { ...alias, signed: 0 }
  pure val wrongScope = { ...peer, signed: 1 }

  type State = {
    b: Offer, expired: bool, pending: Set[str], event: str,
    // The audit list is a ghost record of successful claim decisions,
    // including ones the caller never heard about.
    disk: List[Offer], audit: List[Offer],
  }
  var s: State
  action start(b: Offer): bool = s' = {
    b: b, expired: false, pending: Set(), event: "start", disk: [], audit: [],
  }
  action init = {
    nondet b = Set(retry, alias, peer, newer, independent, otherIssuer,
      { ...independent, challenge: 1 }, changed, omitted, wrongScope).oneOf()
    start(b)
  }

  // The first stage has fixed code 1's policy even for a different ID.
  // A separate staged election code has its own independent binding.
  pure def bound(x: Offer): bool =
    x.signed == x.code and (x.code != 1 or x.policy == pinned)
  pure def unrelated(x: Offer, y: Offer): bool =
    x.policy.issuer != y.policy.issuer or x.policy.election != y.policy.election
  action expire = s' = { ...s, expired: true, event: "expire" }

  // BEGIN IMMEDIATE through COMMIT is one decision. Bound the experiment to
  // two successful decisions, enough to include a retry after a lost reply.
  action claim(who: str, weak: str): bool = all {
    not(s.pending.contains(who)), s.audit.length() < 2,
    val x = if (who == "a") a else s.b
    val fresh = s.disk.indices().forall(i =>
      s.disk[i].code != x.code and s.disk[i].challenge != x.challenge)
    val advances = s.disk.indices().forall(i =>
      unrelated(s.disk[i], x) or s.disk[i].policy.revision < x.policy.revision)
    s' = if (fresh and (advances or weak == "cached") and
             (bound(x) or weak == "unpinned") and (not(s.expired) or weak == "clock"))
      { ...s, audit: s.audit.append(x), pending: s.pending.union(Set(who)), event: "claim",
        disk: if (weak == "late") s.disk else s.disk.append(x) }
      else { ...s, event: "refuse" },
  }

  // Only the connection awaiting a reply is interrupted. Its competitor
  // still holds its own grant. Restart permits a fresh claim attempt.
  action finish(who: str, lost: bool, weak: str): bool = all {
    s.pending.contains(who),
    val x = if (who == "a") a else s.b
    s' = { ...s, pending: s.pending.exclude(Set(who)), event: if (lost) "lost" else "ack",
      disk: if (weak == "late" and not(lost)) s.disk.append(x) else s.disk },
  }
  action attempts(weak: str): bool = {
    nondet who = Set("a", "b").oneOf()
    any { claim(who,weak), finish(who,true,weak), finish(who,false,weak), expire }
  }
  action step = attempts("")
  action stepCached = attempts("cached")
  action stepUnpinned = attempts("unpinned")
  action stepClock = attempts("clock")
  action stepLate = attempts("late")

  invariant durable = s.disk == s.audit
  invariant signedPolicy = s.audit.indices().forall(i => bound(s.audit[i]))
  invariant timely = s.event == "claim" implies not(s.expired)
  invariant oneUse = s.audit.length() == 2 implies
    s.audit[0].code != s.audit[1].code and s.audit[0].challenge != s.audit[1].challenge
  invariant increasing = s.audit.length() == 2 implies
    unrelated(s.audit[0],s.audit[1]) or s.audit[0].policy.revision < s.audit[1].policy.revision

  val lostRetry = s.audit == [a,a] and s.disk == []
  val staleRevision = s.audit == [newer,a]
  val equalRevision = s.audit == [a,peer]
  val policySwap = s.audit == [changed]
  val unsignedAlias = s.audit == [omitted]
  val expiredGrant = s.expired and s.event == "claim"

  run retryTest = start(retry).then(claim("a","")).then(finish("a",true,""))
    .then(claim("b","")).expect(s.event == "refuse" and s.disk == [a])
  run aliasTest = start(alias).then(claim("b","")).then(claim("a",""))
    .expect(s.event == "refuse" and s.disk == [alias])
  run equalTest = start(peer).then(claim("a","")).then(claim("b",""))
    .expect(s.event == "refuse" and s.disk == [a])
  run reverseTest = start(newer).then(claim("b","")).then(finish("b",true,""))
    .then(claim("a","")).expect(s.event == "refuse" and s.disk == [newer])
  run twoPendingTest = start(newer).then(claim("a","")).then(claim("b",""))
    .expect(s.pending == Set("a","b")).then(finish("b",false,"")).then(finish("a",true,""))
    .expect(s.disk == [a,newer] and s.pending == Set())
  run issuerTest = start(otherIssuer).then(claim("a","")).then(claim("b",""))
    .expect(s.disk == [a,otherIssuer])
  run electionTest = start(independent).then(claim("b","")).then(claim("a",""))
    .expect(s.disk == [independent,a])
  run challengeTest = start({ ...independent, challenge: 1 }).then(claim("a",""))
    .then(claim("b","")).expect(s.event == "refuse" and s.disk == [a])
  run substitutedTest = start(changed).then(claim("b","")).expect(s.event == "refuse")
  run scopeTest = start(wrongScope).then(claim("b","")).expect(s.event == "refuse")
  run omittedTest = start(omitted).then(claim("b","")).expect(s.event == "refuse")
  run expiredTest = start(peer).then(expire).then(claim("a","")).expect(s.event == "refuse")
  run lateTest = start(retry).then(claim("a","late")).then(finish("a",true,"late"))
    .then(claim("a","late")).expect(lostRetry)
  run cachedTest = start(newer).then(claim("b","cached")).then(claim("a","cached"))
    .expect(staleRevision)
}
