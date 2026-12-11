// One authenticated writer generation after acknowledged freeze. The close
// ledger awaits one exact request for this role. "exact" includes the signer,
// both journal identities, pins, frozen history and head, mode and statement.
// A and B stand for distinct verified signatures. The signer checkpoint and
// the recorder's independent close ledger survive loss of local state.
module votingSigner {
  type State = {
    authority: str, slot: str, checkpoint: str, work: str,
    reply: str, ledger: str, event: str,
    // History variables for assertions only, never guards.
    calls: str, abandoned: bool,
  }
  var s: State
  action init = s' = {
    authority: "active", slot: "", checkpoint: "", work: "",
    reply: "", ledger: "", event: "init", calls: "never", abandoned: false,
  }
  val current = s.slot == s.checkpoint
  val live = s.authority == "active" and s.ledger == ""
  val refused = { ...s, event: "refused" }
  pure def valid(row: str): bool = row == "A" or row == "B"

  // Only the process that installed a new pending grant can use it.
  // A retry cannot distinguish a never-used grant from a lost signature.
  action grant(exact: bool, retry: bool): bool =
    s' = if (exact and live and current and s.work == "" and
             (s.slot == "" or (retry and s.slot == "pending")))
      { ...s, checkpoint: "pending", slot: "pending", work: "granted", event: "grant" }
      else refused
  action invokeBound(cached: bool, bound: bool): bool = all {
    s.work == "granted",
    s' = if (bound and current and (live or cached))
      { ...s, work: "invoked", calls: if (s.calls == "never") "once" else "twice", event: "invoke" }
      else { ...refused, work: "", abandoned: true },
  }
  action invoke(cached: bool): bool = invokeBound(cached, true)
  // A fence during the call does not erase a verified winner. Storing it
  // does not give permission to return it to the now-fenced recorder.
  action receive(row: str): bool = all {
    s.work == "invoked",
    s' = if (valid(row)) { ...s, work: row, event: "receive" }
      else { ...refused, work: "", abandoned: true },
  }
  action retain = all {
    current, s.slot == "pending", valid(s.work),
    s' = { ...s, slot: s.work, checkpoint: s.work, work: "", event: "retain" },
  }
  action release(exact: bool, cached: bool, early: bool): bool = {
    val row = if (early and valid(s.work)) s.work else s.slot
    s' = if (exact and current and valid(row) and s.ledger == "" and
             (live or cached))
      { ...s, reply: row, event: "release" } else refused
  }
  // A delayed response must still pass the recorder's independent check.
  action commitBound(bound: bool): bool = all {
    s.reply != "",
    s' = if (bound and live) { ...s, ledger: s.reply, reply: "", event: "commit" } else refused,
  }
  action commit = commitBound(true)
  action authority(mode: str): bool = all {
    s.authority != "fenced",
    s' = { ...s, authority: mode, event: "authority" },
  }
  action restart =
    s' = { ...s, reply: "", work: "", event: "restart",
      abandoned: s.abandoned or s.checkpoint == "pending" }
  // The checkpoint advances first. A crash between writes leaves the same
  // mismatch as restoring an older signer database after a successful write.
  action restore(prior: str): bool = all {
    s.checkpoint != "", prior == "" or valid(s.checkpoint),
    s' = { ...s, slot: prior, reply: "", work: "", event: "restore",
      abandoned: s.abandoned or s.checkpoint == "pending" },
  }

  // Both roles use the same slot. The canvass signer also needs the
  // independently checked voting predecessor at every authorization.
  action attempt(weak: str, bound: bool): bool = any {
    grant(bound, weak == "retry"), grant(false, false), invokeBound(weak == "cached", bound),
    receive("A"), receive("B"), receive("invalid"), retain,
    release(bound or weak == "head", weak == "cached", weak == "early"),
    release(false, false, false), commitBound(bound),
    authority("fenced"), authority("offline"), authority("active"), restart,
    restore(""), restore("pending"),
  }
  action step = attempt("", true)
  action stepRetry = attempt("retry", true)
  action stepCached = attempt("cached", true)
  action stepEarly = attempt("early", true)

  invariant currentWriter = Set("grant", "invoke", "release", "commit").contains(s.event)
    implies s.authority == "active"
  invariant exactStage = Set("grant", "invoke", "release").contains(s.event)
    implies current and s.ledger == ""
  invariant durableGrant = s.event == "invoke" implies s.checkpoint == "pending"
  invariant unresolvedStops = s.abandoned implies
    s.checkpoint == "pending" and s.work == "" and s.reply == "" and s.ledger == ""
  invariant retainedFirst = (s.reply != "" implies s.reply == s.checkpoint) and
    (s.ledger != "" implies s.ledger == s.checkpoint)
  invariant atMostOneKeyCall = s.calls != "twice"
  observation reopenedGrant = s.abandoned and s.calls == "never" and s.event == "grant"
  observation doubleIssue = not(atMostOneKeyCall)
  observation fencedCall = s.authority == "fenced" and s.event == "invoke"
  observation fencedReply = s.authority == "fenced" and s.event == "release"
  observation unretainedReply = s.event == "release" and s.checkpoint == "pending"

  run granted = init.then(grant(true, false))
  run called = granted.then(invoke(false))
  run signed = called.then(receive("A"))
  run saved = signed.then(retain)
  run replied = saved.then(release(true, false, false))
  run lostReplyTest = replied.then(restart).then(grant(true, false)).expect(s.event == "refused")
    .then(release(true, false, false)).expect(s.reply == "A" and s.calls == "once")
    .then(commit).then(restart).then(release(true, false, false))
    .expect(s.event == "refused" and s.ledger == "A")
  run grantCrashTest = granted.then(restart).then(grant(true, false))
    .expect(s.event == "refused" and s.calls == "never" and s.slot == "pending")
  run lostSignatureTest = signed.then(restart).then(grant(true, false))
    .then(release(true, false, false)).expect(s.event == "refused" and s.calls == "once" and s.work == "")
  run badSignatureTest = called.then(receive("invalid")).then(grant(true, false))
    .expect(s.event == "refused" and s.slot == "pending" and s.work == "")
  run fenceTest = called.then(authority("fenced")).then(receive("B")).then(retain)
    .then(release(true, false, false)).expect(s.event == "refused" and s.checkpoint == "B")
  run revokedGrantTest = granted.then(authority("fenced")).then(invoke(false))
    .expect(s.event == "refused" and s.calls == "never" and s.slot == "pending")
  run delayedTest = replied.then(authority("fenced")).then(commit)
    .expect(s.event == "refused" and s.ledger == "")
  run outageTest = saved.then(authority("offline")).then(release(true, false, false))
    .expect(s.event == "refused").then(authority("active")).then(release(true, false, false))
    .then(commit).expect(s.ledger == "A" and s.calls == "once")
  run bindingTest = init.then(grant(false, false)).expect(s.slot == "" and s.event == "refused")
    .then(grant(true, false)).then(invoke(false)).then(receive("A")).then(retain)
    .then(release(false, false, false)).expect(s.reply == "" and s.event == "refused")
  run rollbackTest = saved.then(restore("")).then(grant(true, false)).expect(s.event == "refused")
    .then(release(true, false, false)).expect(s.event == "refused" and s.checkpoint == "A")
  run unresolvedTest = granted.then(restart).then(grant(true, true)).expect(reopenedGrant)
  run doubleIssueTest = signed.then(restart).then(grant(true, true)).then(invoke(false)).expect(doubleIssue)
  run staleGrantTest = granted.then(authority("fenced")).then(invoke(true)).expect(fencedCall)
  run staleReplyTest = saved.then(authority("fenced")).then(release(true, true, false)).expect(fencedReply)
  run prematureTest = signed.then(release(true, false, true)).expect(unretainedReply)
}

// Symmetry fixes the enrolled predecessor to voting request V and winning
// row X. Y is another valid signature on V at the same frozen head. Each
// view is what the signer can read at the next check, including on reopen.
// Changing this view never changes the independently pinned predecessor.
module canvassSigner {
  import votingSigner.*

  type View = { request: str, winner: str, ack: bool, statement: str }
  var view: View
  pure def derived(row: str): str = if (row == "X") "CX" else "CY"
  pure val enrolled = { request: "V", winner: "X", ack: true, statement: derived("X") }
  pure val rival = { ...enrolled, winner: "Y", statement: derived("Y") }
  pure val stale = { ...enrolled, statement: derived("Y") }
  pure val pending = { ...enrolled, ack: false }
  pure val changed = { ...enrolled, request: "other" }
  val bound = view == enrolled

  action initCanvass = all { init, view' = enrolled }
  action observe(evidence: View): bool = all { view' = evidence, s' = { ...s, event: "observe" } }
  action advance(weak: str): bool = any {
    observe(enrolled), observe(rival), observe(stale), observe(pending), observe(changed),
    all { view' = view, attempt(weak, bound) },
  }
  action stepCanvass = advance("")
  // The weaker signer accepts the frozen head alone on a saved hit.
  action stepHeadOnly = advance("head")

  invariant exactVotingRow = Set("grant", "invoke", "release", "commit").contains(s.event)
    implies view.ack and view.request == "V" and view.winner == "X" and
      view.statement == derived(view.winner)
  observation otherWinner = s.event == "release" and view == rival
  observation wrongStatement = s.event == "release" and view == stale
  observation unacknowledged = s.event == "release" and view == pending

  action requestCanvass = all { view' = view, grant(bound, false) }
  action keyCall = all { view' = view, invokeBound(false, bound) }
  action replayRow(headOnly: bool): bool = all {
    view' = view, release(bound or headOnly, false, false),
  }
  run canvassSaved = initCanvass.then(requestCanvass).then(keyCall)
    .then(all { view' = view, receive("A") }).then(all { view' = view, retain })
    .then(all { view' = view, restart })
  run canvassBindingTest = initCanvass.then(observe(pending)).then(requestCanvass)
    .expect(s.event == "refused" and s.slot == "")
    .then(observe(changed)).then(requestCanvass).expect(s.event == "refused")
    .then(observe(stale)).then(requestCanvass).expect(s.event == "refused")
    .then(observe(enrolled)).then(requestCanvass).then(observe(rival)).then(keyCall)
    .expect(s.event == "refused" and s.calls == "never" and s.abandoned)
  run canvassRetryTest = canvassSaved.then(observe(rival)).then(replayRow(false))
    .expect(s.event == "refused" and s.reply == "")
    .then(observe(stale)).then(replayRow(false)).expect(s.event == "refused")
    .then(observe(pending)).then(replayRow(false)).expect(s.event == "refused")
    .then(observe(enrolled)).then(replayRow(false)).expect(s.reply == "A" and s.calls == "once")
  run canvassSubstitutionTest = canvassSaved.then(observe(rival)).then(replayRow(true))
    .expect(otherWinner)
}
