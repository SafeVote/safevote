// Explicit setup recovery before the first signing request. One frozen poll,
// role, key roster, writer generation and bound close ledger. A and B
// identify rival fresh signer instances. signer-provisioning.ts rehearses
// the outside decision with its own SQLite file and a role fence. The
// ordinary poll still refuses a partial pair. Independent custody and
// authentication of all three stores remain deployment assumptions.
module signerProvisioning {
  type State = {
    // outside: "" unprovisioned, "planned" reserves this scope, "unused"
    // names the authenticated empty checkpoint, then the revision-zero
    // identity. Only the rollback control can lose the outside decision.
    outside: str, gate: str, requested: bool,
    // An authenticated empty checkpoint has a custodian ID but no signer anchor.
    // A shell is a signer file without a committed revision-zero row.
    checkpoint: str, signer: str, candidate: str, phase: str, loaded: str,
    event: str,
    // Observation only. Remember the first two outside claims independently
    // of the first local anchor: a claim may survive without a local commit.
    claims: List[str], first: str,
  }
  var s: State
  action init = s' = {
    outside: "", gate: "active", requested: false, checkpoint: "", signer: "",
    candidate: "", phase: "", loaded: "", event: "init", claims: [], first: "",
  }
  pure def identity(id: str): bool = id == "A" or id == "B"
  val current = s.gate == "active"
  val authorized = current and not(s.requested)
  val empty = s.checkpoint == "empty" and s.signer == ""
  val paired = identity(s.signer) and s.signer == s.checkpoint and s.signer == s.outside
  val refused = { ...s, event: "refused" }
  val stopped = { ...s, candidate: "", phase: "", loaded: "" }

  // Explicit provisioning authority only. An ordinary restart never writes
  // either file. The grant binds the frozen scope and checkpoint custodian.
  action authorize =
    s' = if (authorized and s.outside == "" and s.checkpoint == "" and s.signer == "")
      { ...s, outside: "planned", event: "authorize" } else refused
  action createCheckpoint =
    s' = if (authorized and s.outside == "planned" and s.checkpoint == "" and s.signer == "")
      { ...s, checkpoint: "empty", event: "checkpoint" } else refused

  // Recording the custodian's authenticated empty file is a separate
  // outside write. A missing registered file cannot be registered anew.
  action confirmEmpty =
    s' = if (authorized and s.outside == "planned" and empty)
      { ...s, outside: "unused", event: "confirm" } else refused

  // A fresh or resumed explicit attempt must win exclusive file creation.
  // No overwriting an existing signer, even a schema-only file.
  action begin(id: str, trustEmpty: bool): bool =
    s' = if (authorized and empty and (s.outside == "unused" or trustEmpty))
      { ...s, candidate: id, signer: "shell", phase: "opened", event: "begin" }
      else refused
  // Consume the independent decision before checkpoint.change(null, rev0).
  // This CAS, the checkpoint commit and the local signer commit are separate.
  def remember(id: str): List[str] =
    if (s.claims.length() < 2) s.claims.append(id) else s.claims
  action claim = all {
    s.phase == "opened",
    s' = if (authorized and s.outside == "unused")
      { ...s, outside: s.candidate, phase: "claimed", claims: remember(s.candidate), event: "claim" }
      else refused,
  }
  action anchor(weak: str): bool = all {
    s.phase == "claimed" or (s.phase == "opened" and
      (weak == "empty" or (weak == "late" and s.outside == "unused"))),
    s' = if (authorized and s.checkpoint == "empty")
      { ...s, checkpoint: s.candidate, phase: "anchored", event: "anchor",
        first: if (s.first == "") s.candidate else s.first } else refused,
  }
  // A fence cannot undo an admitted write. It must prevent publication.
  action commit = all {
    s.phase == "anchored",
    s' = { ...stopped, signer: s.candidate, event: "commit" },
  }
  action claimLate = all {
    authorized, s.outside == "unused", identity(s.signer), s.signer == s.checkpoint,
    s' = { ...s, outside: s.signer, claims: remember(s.signer), event: "late" },
  }

  // Reopen an intact pair only. A role request can predate a reopen but
  // never first provisioning. Signing itself belongs to the signer models.
  action publish(cached: bool): bool =
    s' = if (paired and (current or cached))
      { ...s, loaded: s.signer, event: "publish" } else refused
  action request = all {
    current, paired, s.loaded == s.signer, not(s.requested),
    s' = { ...s, requested: true, event: "request" },
  }
  action admit(cached: bool): bool =
    s' = if (s.requested and paired and s.loaded == s.signer and (current or cached))
      { ...s, event: "admit" } else refused

  action crash = s' = { ...stopped, event: "restart" }
  action withdraw(reason: str): bool = all {
    current, s' = { ...s, gate: reason, event: "withdraw" },
  }
  // The old empty checkpoint can reappear without the signer. Losing only
  // one file or receiving a different custodian's empty file is also unsafe.
  action restore(which: str): bool = all {
    s.checkpoint != "",
    s' = if (which == "both")
      { ...stopped, checkpoint: "empty", signer: "", event: "restore" }
      else if (which == "signer") { ...stopped, signer: "", event: "restore" }
      else { ...stopped, checkpoint: which, event: "restore" },
  }

  // Weak control only. After the local pair has been restored to its
  // pre-issue state, restore the authority's genuine old unused decision too.
  // No request, credential substitution or bypass of a normal check is needed.
  action restoreAuthority = all {
    authorized, empty, identity(s.outside),
    s' = { ...stopped, outside: "unused", event: "authorityRestore" },
  }

  action attempt(weak: str): bool = any {
    authorize, createCheckpoint, confirmEmpty, begin("A",weak == "empty"), begin("B",weak == "empty"),
    claim, anchor(weak), commit, all { weak == "late", claimLate },
    publish(weak == "cached"), request, admit(weak == "cached"),
    crash, withdraw("fenced"), withdraw("unavailable"), withdraw("wrongScope"),
    restore("both"), restore("signer"), restore(""), restore("empty"), restore("foreign"),
    all { weak == "rollback", restoreAuthority },
  }
  action step = attempt("")
  action stepEmpty = attempt("empty")
  action stepLate = attempt("late")
  action stepCached = attempt("cached")
  action stepRollback = attempt("rollback")

  invariant neverIssued = s.event == "begin" implies s.outside == "unused" and s.checkpoint == "empty"
  invariant beforeRequest = Set("authorize","checkpoint","confirm","begin","claim","anchor").contains(s.event)
    implies not(s.requested)
  invariant singleClaim = s.claims.length() <= 1
  invariant claimFirst = s.event == "anchor" implies s.outside == s.checkpoint
  invariant sameIdentity = s.first == "" or
    ((identity(s.checkpoint) implies s.checkpoint == s.first) and
     (identity(s.outside) implies s.outside == s.first))
  invariant activeWriter = Set("authorize","checkpoint","confirm","begin","claim","anchor","publish","request","admit")
    .contains(s.event) implies current
  invariant completePair = Set("publish","request","admit").contains(s.event) implies
    paired and s.loaded == s.signer
  invariant requestFirst = s.event == "admit" implies s.requested

  observation reusedEmpty = s.event == "begin" and s.outside == "A" and s.candidate == "B"
  observation unanchoredRival = s.event == "claim" and s.claims == ["A","B"] and
    s.first == "" and s.checkpoint == "empty"
  observation secondIdentity = s.event == "anchor" and s.first == "A" and s.checkpoint == "B"
  observation lateDecision = s.event == "commit" and s.outside == "unused"
  observation revokedPublication = s.event == "publish" and s.gate == "fenced"
  observation revokedUse = s.event == "admit" and s.gate == "fenced"

  run created = init.then(authorize).then(createCheckpoint)
  run prepared = created.then(confirmEmpty)
  run opened = prepared.then(begin("A",false))
  run claimed = opened.then(claim)
  run anchored = claimed.then(anchor(""))
  run installed = anchored.then(commit)
  run requested = installed.then(publish(false)).then(request)
  run registrationTest = created.then(crash).then(begin("A",false)).expect(s.event == "refused")
    .then(confirmEmpty).then(begin("A",false)).expect(s.event == "begin")
  run missingEmptyTest = prepared.then(restore("")).then(createCheckpoint).expect(s.event == "refused")
    .then(confirmEmpty).expect(s.event == "refused")
  run emptyRecoveryTest = prepared.then(crash).then(publish(false)).expect(s.event == "refused")
    .then(begin("A",false)).then(claim).then(anchor("")).then(commit).then(publish(false))
    .then(request).then(admit(false)).expect(s.event == "admit" and s.loaded == "A")
  run exclusiveTest = opened.then(begin("B",false)).expect(s.event == "refused" and s.candidate == "A")
    .then(claim).then(anchor("")).then(commit).expect(s.signer == "A")
  run shellTest = opened.then(crash).then(begin("B",false))
    .expect(s.event == "refused" and s.signer == "shell")
  run claimCrashTest = claimed.then(crash).then(restore("signer")).then(begin("B",false))
    .expect(s.event == "refused" and s.outside == "A" and s.checkpoint == "empty")
    .then(begin("A",false)).expect(s.event == "refused" and s.first == "" and s.claims == ["A"])
  run splitTest = anchored.then(crash).then(publish(false)).expect(s.event == "refused")
    .then(begin("B",false)).expect(s.event == "refused" and s.checkpoint == "A")
  run intactTest = requested.then(crash).then(publish(false)).then(admit(false))
    .expect(s.event == "admit" and s.loaded == "A")
  run lostSignerTest = installed.then(restore("signer")).then(publish(false)).expect(s.event == "refused")
    .then(begin("B",false)).expect(s.event == "refused")
  run lostCheckpointTest = installed.then(restore("")).then(createCheckpoint).expect(s.event == "refused")
    .then(publish(false)).expect(s.event == "refused")
  run wrongFileTest = prepared.then(restore("foreign")).then(begin("A",false)).expect(s.event == "refused")
  run rollbackTest = installed.then(restore("both")).then(begin("B",false))
    .expect(s.event == "refused" and s.outside == "A")
  run checkpointRollbackTest = installed.then(restore("empty")).then(publish(false))
    .expect(s.event == "refused" and s.signer == "A" and not(s.requested))
    .then(restore("signer")).then(begin("B",false))
    .expect(s.event == "refused" and s.claims == ["A"])
  run authorityRollbackTest = claimed.then(crash).then(restore("signer"))
    .then(begin("B",false)).expect(s.event == "refused")
    .then(restoreAuthority).then(begin("B",false)).then(claim).expect(unanchoredRival)
  run wholeRollbackTest = installed.then(restore("both")).then(restoreAuthority)
    .then(begin("B",false)).then(claim).then(anchor("")).expect(secondIdentity)
  run priorRequestTest = requested.then(restore("both")).then(begin("B",true)).expect(s.event == "refused")
  run unavailableTest = prepared.then(crash).then(withdraw("unavailable")).then(begin("A",false))
    .expect(s.event == "refused")
  run changedScopeTest = prepared.then(withdraw("wrongScope")).then(begin("A",false)).expect(s.event == "refused")
  run fenceTest = anchored.then(withdraw("fenced")).then(commit).then(publish(false))
    .expect(s.event == "refused" and s.signer == "A")
  run emptyAloneTest = installed.then(restore("both")).then(begin("B",true)).expect(reusedEmpty)
    .then(anchor("empty")).expect(secondIdentity)
  run lateTest = opened.then(anchor("late")).then(commit).expect(lateDecision)
    .then(restore("both")).then(begin("B",false)).then(anchor("late")).expect(secondIdentity)
  run cachedTest = requested.then(withdraw("fenced")).then(admit(true)).expect(revokedUse)
}
