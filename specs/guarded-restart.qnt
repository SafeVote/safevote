// A retained, guarded assignment with two potential restart processes. Public
// key authentication and envelope verification are abstracted as exact matches.
module guardedRestart {
  type Authorization = { reviewer: str, purpose: str, id: str, signed: bool }
  pure val good: Authorization = {
    reviewer: "custodian", purpose: "restart", id: "checkpoint", signed: true,
  }
  pure val wrongReviewer = { ...good, reviewer: "operator" }
  pure val wrongPurpose = { ...good, purpose: "sign" }
  pure val wrongId = { ...good, id: "other" }
  pure val unsigned = { ...good, signed: false }
  pure val inputs = Set(good, wrongReviewer, wrongPurpose, wrongId, unsigned)
  pure val processes = Set("A", "B")
  pure val closed = Map("A" -> "", "B" -> "")
  pure def bump(n: int): int = if (n == 0) 1 else 2

  type State = {
    jobs: str -> str, grant: str, checkpoint: str, unlockSpent: bool, vaultSpent: bool,
    opened: int, calls: int,
  }
  var s: State
  action init = s' = { jobs: closed, grant: "missing", checkpoint: "",
    unlockSpent: false, vaultSpent: false, opened: 0, calls: 0 }

  // A single custodian issue can move the independent grant from missing
  // to ready. Re-presenting the signed bytes cannot re-create a spent grant.
  action issue = all {
    s.grant == "missing", s.checkpoint == "", s' = { ...s, grant: "ready" },
  }
  action review(p: str, a: Authorization, envelopeMatches: bool): bool = all {
    s.jobs.get(p) == "",
    val pass = a == good and envelopeMatches and not(s.unlockSpent) and
      not(s.vaultSpent) and s.checkpoint == ""
    s' = if (pass) { ...s, jobs: s.jobs.set(p, "reviewed") } else s,
  }
  // An ordinary restore of this same guarded envelope must fail. The control
  // bypasses that guard and exposes a handle without a signed restart request.
  action ordinary(p: str, bypass: bool): bool = all {
    s.jobs.get(p) == "",
    s' = if (bypass) { ...s, jobs: s.jobs.set(p, "open"), opened: bump(s.opened) } else s,
  }
  action claim(p: str, skipGrant: bool): bool = all {
    s.jobs.get(p) == "reviewed",
    s' = if (skipGrant) { ...s, jobs: s.jobs.set(p, "claimed") }
      else if (s.grant == "ready") { ...s, jobs: s.jobs.set(p, "claimed"), grant: p }
      else { ...s, jobs: s.jobs.set(p, "") },
  }
  // Crashing between claim and release burns the restart without an opener.
  action release(p: str): bool = all {
    s.jobs.get(p) == "claimed",
    s' = { ...s, jobs: s.jobs.set(p, "open"), opened: bump(s.opened) },
  }
  action unlock(p: str): bool = all {
    s.jobs.get(p) == "open",
    s' = if (s.unlockSpent or s.vaultSpent) { ...s, jobs: s.jobs.set(p, "") }
      else { ...s, unlockSpent: true, jobs: s.jobs.set(p, "unlocked") },
  }
  action vault(p: str): bool = all {
    s.jobs.get(p) == "unlocked",
    s' = if (s.vaultSpent) { ...s, jobs: s.jobs.set(p, "") }
      else { ...s, vaultSpent: true, jobs: s.jobs.set(p, "spent-local") },
  }
  action permit(p: str): bool = all {
    s.jobs.get(p) == "spent-local",
    s' = if (s.checkpoint != "") { ...s, jobs: s.jobs.set(p, "") }
      else { ...s, checkpoint: p, jobs: s.jobs.set(p, "permitted") },
  }
  action sign(p: str): bool = all {
    s.jobs.get(p) == "permitted",
    s' = { ...s, jobs: s.jobs.set(p, ""), calls: bump(s.calls) },
  }
  action crash(p: str): bool = s' = { ...s, jobs: s.jobs.set(p, "") }
  // Either local backup or both may be restored even while a caller is open.
  action restore(u: bool, v: bool): bool = s' = { ...s,
    unlockSpent: s.unlockSpent and not(u), vaultSpent: s.vaultSpent and not(v) }

  action attempt(bypass: bool, skipGrant: bool): bool = {
    nondet p = processes.oneOf()
    any {
      issue, { nondet a = inputs.oneOf(); nondet matches = Set(false, true).oneOf()
        review(p, a, matches) }, ordinary(p, bypass), claim(p, skipGrant), release(p),
      unlock(p), vault(p), permit(p), sign(p), crash(p),
      restore(true, false), restore(false, true), restore(true, true),
    }
  }
  action step = attempt(false, false)
  action stepBypass = attempt(true, false)
  action stepMissingGrant = attempt(false, true)

  invariant oneOpener = s.opened <= 1
  invariant grantBeforeOpen = processes.forall(p =>
    Set("claimed", "open", "unlocked", "spent-local", "permitted").contains(s.jobs.get(p))
      implies s.grant == p)
  invariant onlyWinnerSigns = s.checkpoint != "" implies s.checkpoint == s.grant
  invariant checkpointBeforeKey = s.calls > 0 implies s.checkpoint != ""
  invariant oneSignature = s.calls <= 1 and s.calls <= s.opened
  observation honestSignature = s.calls == 1
  observation openedWithoutGrant = s.opened > 0 and s.grant == "missing"
  observation replayedOpening = s.opened == 2

  run bothReviewed = init.then(issue).then(review("A", good, true)).then(review("B", good, true))
  run opened = bothReviewed.then(claim("B", false)).then(release("B"))
  run localsSpent = opened.then(unlock("B")).then(vault("B"))
  run signed = localsSpent.then(permit("B")).then(sign("B"))
  run raceTest = signed.then(claim("A", false))
    .expect(s.jobs == closed and s.grant == "B" and s.opened == 1 and s.calls == 1)
  run inputsTest = init.then(issue).then(review("A", wrongReviewer, true)).expect(s.jobs == closed)
    .then(review("A", wrongPurpose, true)).expect(s.jobs == closed)
    .then(review("A", wrongId, true)).expect(s.jobs == closed)
    .then(review("A", unsigned, true)).expect(s.jobs == closed)
    .then(review("A", good, false)).expect(s.jobs == closed)
    .then(ordinary("A", false)).expect(s.jobs == closed and s.grant == "ready")
  run absentGrantTest = init.then(review("A", good, true)).then(claim("A", false))
    .expect(s.jobs == closed and s.opened == 0)
  run crashBeforeGrantTest = bothReviewed.then(crash("A")).then(claim("B", false)).then(release("B"))
    .expect(s.opened == 1 and s.grant == "B")
  run lostRestartTest = bothReviewed.then(claim("A", false)).then(crash("A")).then(claim("B", false))
    .expect(s.jobs == closed and s.opened == 0 and s.grant == "A" and s.checkpoint == "")
  run beforeSignReplayTest = localsSpent.then(crash("B")).then(restore(true, true))
    .then(claim("A", false)).then(review("A", good, true)).then(claim("A", false))
    .expect(s.jobs == closed and s.opened == 1 and s.calls == 0 and s.checkpoint == "")
  run lostSigningPermitTest = localsSpent.then(permit("B")).then(crash("B"))
    .then(restore(true, true)).then(claim("A", false))
    .expect(s.jobs == closed and s.checkpoint == "B" and s.calls == 0)
  run afterSignReplayTest = signed.then(restore(true, true)).then(claim("A", false))
    .then(review("A", good, true)).then(ordinary("A", false))
    .expect(s.jobs == closed and s.calls == 1 and s.opened == 1 and s.checkpoint == "B")
  run ordinaryBypassTest = init.then(ordinary("A", true)).expect(openedWithoutGrant)
  run missingCommitTest = init.then(review("A", good, true)).then(claim("A", true)).then(release("A"))
    .expect(openedWithoutGrant).then(crash("A")).then(review("B", good, true))
    .then(claim("B", true)).then(release("B")).expect(replayedOpening)
}
