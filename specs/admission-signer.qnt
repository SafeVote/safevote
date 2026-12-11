// One supervised reservation at a fixed serial. Q includes the authenticated
// writer generation, pins, prior history, position, payload, credential,
// checkpoint text and roster. The original signer ID is A by symmetry.
// The journal holds its ID, revision and digest. A split stands for any
// disagreement with the local signer file, including a lost local commit.
module admissionSigner {
  import checkpointSigner.* from "./checkpoint-signer"

  // Before ACK only the signer anchor and winner change within this slot.
  // "sent" is a volatile complete note, "winner" the independently saved
  // note, "committed" the same note also in the original primary.
  type Journal = { anchor: str, phase: str, committed: bool }
  var j: Journal
  action initAdmission = all { init, j' = { anchor: "", phase: "pending", committed: false } }
  val attached = j.anchor == "A"
  val signing = attached and j.phase == "pending"
  val savedNote = s.revision == 5 and verified(s.intake) and verified(s.witness)
  val recorded = Set("winner","committed","ack").contains(j.phase)

  // The first revision-zero CAS wins. An equally fresh competing file B
  // cannot become the owner just because the reservation serial is unchanged.
  action provision(serialOnly: bool): bool = all {
    j.phase == "pending",
    if (authorized and (j.anchor == "" or (serialOnly and s.revision == 0)))
      all { j' = { ...j, anchor: if (j.anchor == "") "A" else "B" },
            s' = { ...s, event: "provision" } }
    else all { j' = j, s' = refused },
  }
  action begin(q: str): bool = all {
    j' = j,
    if (signing) bind(q) else s' = refused,
  }
  // Only the process which won the revision CAS owns the volatile grant.
  // A racing retry can attempt the same grant without taking it over.
  action claim(key: str): bool = all {
    j' = j,
    if (signing) grant(key, false) else s' = refused,
  }
  action call(cached: bool): bool = all { signing, j' = j, invoke(cached) }
  action reply(row: str): bool = all { signing, j' = j, receive(row, false) }
  // Unlike a close signer, the CAS which saves each part uses the active
  // reservation authority. A fence also blocks retention of a late reply.
  action savePart(cached: bool): bool = all {
    signing, j' = j, verified(s.work),
    if (authorized or cached) retain else s' = refused,
  }
  action crash = all {
    if (s.revision == 0) s' = { ...s, event: "restart" } else restart,
    j' = if (j.phase == "sent") { ...j, phase: "pending" } else j,
  }
  action split = all {
    attached, j.phase != "committed", mismatch,
    j' = if (j.phase == "sent") { ...j, phase: "pending" } else j,
  }
  action withdraw = all { j' = j, fence }
  action reopen(q: str, weak: str): bool = all {
    attached, j' = j, s.work == "stopped",
    // A revision by itself is no evidence of the matching file digest.
    if (weak == "serial" and s.stale and s.writer == "active" and
        not(pending) and s.request == q)
      s' = { ...s, work: "", event: "resume" }
    else if (j.committed) s' = refused else resume(q,20,weak),
  }

  // The only valid complete note consists of the exact two saved parts.
  // A retry after a lost reply can deliver it again without either key.
  action send = all {
    signing,
    if (authorized and savedNote and s.work == "")
      all { j' = { ...j, phase: "sent" }, release("") }
    else all { j' = j, s' = refused },
  }
  action choose = all {
    j.phase == "sent",
    if (authorized and attached and savedNote)
      all { j' = { ...j, phase: "winner" }, s' = { ...s, event: "choose" } }
    else all { j' = j, s' = refused },
  }
  // Supervised restart before commit needs matching copies. After commit
  // explicit recovery can check the original primary and exact journal
  // winner directly. ACK retires the anchor but preserves that winner.
  action commit = all {
    j.phase == "winner",
    if (authorized and attached and savedNote and s.work == "")
      all { j' = { ...j, phase: "committed", committed: true }, s' = { ...s, event: "commit" } }
    else all { j' = j, s' = refused },
  }
  action acknowledge(early: bool): bool = all {
    if (s.writer == "active" and (j.phase == "committed" or (early and j.phase == "winner")))
      all { j' = { ...j, anchor: "", phase: "ack" }, s' = { ...s, event: "ack" } }
    else all { j' = j, s' = refused },
  }

  action drive(weak: str): bool = any {
    provision(weak == "serial"), begin("Q"), begin("X"),
    claim("intake"), claim("witness"), call(weak == "cached"),
    reply("A"), reply("B"), reply("invalid"), savePart(weak == "cached"),
    crash, split, withdraw, reopen("Q",weak), reopen("X",weak),
    send, choose, commit, acknowledge(weak == "early"),
  }
  action stepAdmission = drive("")
  action stepSerial = drive("serial")
  action stepGrant = drive("retry")
  action stepFence = drive("cached")
  action stepEarly = drive("early")

  invariant boundSigner = j.phase == "ack" or (s.revision == 0 and j.anchor == "") or attached
  invariant activeOnly = Set("provision","retain","choose","commit","ack").contains(s.event)
    implies s.writer == "active"
  invariant exactPending = Set("grant","invoke","retain").contains(s.event) implies signing
  invariant completeWinner = recorded implies savedNote
  invariant retiredAfterCommit = j.phase == "ack" implies j.committed and j.anchor == ""
  observation replacedFile = j.anchor == "B"
  observation splitResume = s.stale and s.event == "resume"
  observation staleSave = s.event == "retain" and s.writer == "fenced"
  observation earlyRetirement = j.phase == "ack" and not(j.committed)

  run admissionReady = initAdmission.then(provision(false)).then(begin("Q"))
  run admissionGrant = admissionReady.then(claim("intake"))
  run admissionFirst = admissionGrant.then(call(false)).then(reply("A")).then(savePart(false))
  run admissionSecond = admissionFirst.then(claim("witness")).then(call(false))
  run admissionDone = admissionSecond.then(reply("B")).then(savePart(false))
  run admissionSaved = admissionDone.then(send).then(choose)
  run admissionIdentityTest = initAdmission.then(begin("Q")).expect(s.event == "refused")
    .then(provision(false)).then(crash).then(provision(false)).expect(s.event == "refused" and attached)
    .then(begin("X")).expect(s.revision == 0 and s.event == "refused")
  run admissionConcurrentTest = admissionGrant.then(claim("intake"))
    .expect(s.event == "refused" and s.work == "granted")
    .then(call(false)).then(reply("A")).then(savePart(false)).then(claim("intake"))
    .expect(s.event == "refused" and s.intakeCalls == 1 and s.revision == 3)
  run admissionLostGrantTest = admissionGrant.then(crash).then(reopen("Q",""))
    .expect(s.event == "refused" and s.intakeCalls == 0 and s.revision == 2)
  run admissionLostReplyTest = admissionSecond.then(reply("B")).then(crash).then(reopen("Q",""))
    .expect(s.event == "refused" and s.witnessCalls == 1 and s.revision == 4)
  run admissionResumeTest = admissionFirst.then(crash).then(reopen("X",""))
    .expect(s.event == "refused").then(reopen("Q","")).then(claim("witness"))
    .then(call(false)).then(reply("B")).then(savePart(false)).then(send)
    .expect(s.signedAt == 10 and s.intake == "A" and s.witness == "B" and noDoubleIssue)
  run admissionCompleteTest = admissionDone.then(send).then(crash).then(reopen("Q",""))
    .then(send).then(choose).then(crash).then(reopen("Q","")).then(commit).then(crash)
    .then(reopen("Q","")).expect(s.event == "refused")
    .then(acknowledge(false)).expect(j.phase == "ack" and j.anchor == "" and noDoubleIssue)
  run admissionInvalidTest = admissionGrant.then(call(false)).then(reply("invalid"))
    .then(claim("intake")).expect(s.event == "refused" and s.lost and s.revision == 2)
  run admissionFenceTest = admissionSecond.then(withdraw).then(reply("B")).then(savePart(false))
    .expect(s.event == "refused" and s.revision == 4 and attached)
  run admissionLateTest = admissionDone.then(send).then(withdraw).then(choose)
    .expect(s.event == "refused" and not(recorded))
  run admissionSplitTest = admissionSaved.then(split).then(reopen("Q","")).then(commit)
    .expect(s.event == "refused" and j.phase == "winner" and s.stale)
  run admissionSerialTest = initAdmission.then(provision(false)).then(provision(true)).expect(replacedFile)
  run admissionDigestTest = admissionFirst.then(split).then(reopen("Q","serial")).expect(splitResume)
  run admissionRetryTest = admissionSecond.then(crash).then(reopen("Q","retry"))
    .then(call(false)).expect(repeatedWitness)
  run admissionStaleTest = admissionGrant.then(withdraw).then(call(true)).expect(fencedUse)
  run admissionStaleSaveTest = admissionSecond.then(withdraw).then(reply("B")).then(savePart(true))
    .expect(staleSave)
  run admissionEarlyTest = admissionSaved.then(acknowledge(true)).expect(earlyRetirement)
}
