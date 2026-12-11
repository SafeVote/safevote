// -*- mode: Bluespec; -*-

/// Final three stages of a guarded tally. One acknowledged verified close,
/// one external guardian packet, two ordered count statements, one writer.
/// A and B are competing valid signatures for the first row. A2 and B2
/// include the second row. The independent ledger survives primary loss.
/// The original first choice is ghost state. Lean verification is abstract.
module guardedTally {
  type State = {
    prefix: str, seen: str, choice: str,
    guardians: bool, batch: str, intent: str, local: str, winner: str,
    verified: bool, primary: str, ack: bool, status: str, event: str,
  }
  var s: State
  action init = s' = {
    prefix: "", seen: "", choice: "",
    guardians: false, batch: "", intent: "", local: "", winner: "",
    verified: false, primary: "", ack: false, status: "active", event: "init",
  }
  val active = s.status == "active"
  val counting = s.guardians and s.batch == ""
  val request = if (not(s.guardians)) "closed" else if (counting) "both"
    else if (s.batch == "A") "WA" else "WB"
  val one = Set("A","B").contains(s.prefix)
  val full = Set("A2","B2").contains(s.prefix)
  val retained = if (counting) Set("A","B").contains(s.winner)
    else if (s.guardians) s.winner == "N" else s.winner == "G"
  val copies = retained and s.primary == s.winner
  val refused = { ...s, event: "refused" }
  action begin = s' = if (active and s.intent == "")
    { ...s, intent: request, event: "intent" } else refused

  // The exact prior must still match before dispatch and at append. A
  // restart loses verification but leaves both durable signatures intact.
  val current = s.seen == s.prefix
  action dispatch(weak: str): bool = all {
    s.local == "",
    s' = if (s.intent == request and s.winner == "" and not(full) and
             ((active and current) or (weak == "once" and one)))
      { ...s, event: "call", local:
        if (not(s.guardians)) "guardian"
        else if (counting) (if (s.seen == "") "first" else "second")
        else if (weak == "stale") "WA" else request }
      else refused,
  }
  // A count reply includes validation against its ordered statement before
  // the independent append. No prefix is visible in the primary.
  action reply(valid: bool, weak: str): bool = all {
    s.local != "",
    s' = if (not(active) or not(valid) or s.winner != "" or
             (not(current) and weak != "overwrite") or
             (s.batch != "" and s.local != request))
      { ...refused, local: "" }
      else if (counting) {
        val extended = if (s.local == "first") "A" else if (s.prefix == "B") "B2" else "A2"
        { ...s, prefix: extended, seen: extended, choice: if (s.choice == "") "A" else s.choice,
          local: "", event: "append" }
      }
      else { ...s, local: "", winner: if (s.guardians) "N" else "G",
             verified: true, event: "retain" },
  }
  action compete = all {
    active, s.local == "first", s.prefix == "",
    s' = { ...s, prefix: "B", choice: "B", event: "race" },
  }
  // Full coverage and literal byte equality precede atomic replacement
  // of the two independent rows by one retained batch.
  action compact(partial: bool): bool =
    s' = if (active and s.local == "" and current and (full or (partial and one)))
      { ...s, prefix: "", seen: "", winner: if (one) "partial" else
          if (s.prefix == "B2") "B" else "A", verified: true, event: "retain" }
      else refused
  action recheck = s' = if (active and s.local == "" and s.prefix != "")
    { ...s, seen: s.prefix, event: "verify" }
    else if (active and retained and s.local == "")
      { ...s, verified: true, event: "verify" } else refused
  action install = s' = if (active and retained and s.verified and not(s.ack) and s.primary == "")
    { ...s, primary: s.winner, event: "install" } else refused
  action acknowledge = s' = if (active and copies and s.verified and not(s.ack))
    (if (s.batch != "") { ...s, ack: true, event: "ack" }
     else { ...s, guardians: true, batch: if (counting) s.winner else "",
            winner: "", verified: false, primary: "", intent: "", event: "advance" })
    else refused
  action release(early: bool): bool =
    s' = if (active and s.batch != "" and copies and s.verified and (early or s.ack))
      { ...s, event: "release" } else refused

  action restart = s' = { ...s, local: "", seen: "", verified: false, event: "restart" }
  action rollback = all {
    s.primary != "",
    s' = { ...s, primary: "", event: "rollback" },
  }
  action stop(reason: str): bool = all {
    active,
    s' = { ...s, status: reason, event: "stop" },
  }
  action attempt(weak: str): bool = any {
    begin, dispatch(weak), reply(true,weak), reply(false,weak), compete, compact(false),
    recheck, install, acknowledge, release(weak == "early"), restart, rollback,
    stop("fenced"), stop("missing"),
  }
  action step = attempt("")
  action stepOnce = attempt("once")
  action stepPartial = any { step, compact(true) }
  action stepOverwrite = any { step, reply(true,"overwrite") }
  action stepStale = any { step, dispatch("stale") }
  action stepEarly = attempt("early")

  invariant eachCall = s.event == "call" implies active and s.winner == "" and s.intent == request
    and current and (not(counting) or (s.local == "first" and s.prefix == "") or (s.local == "second" and one))
  invariant currentReply = Set("append","retain","install","advance","ack").contains(s.event) implies active
  invariant prefixPreserved = all {
    s.prefix != "" implies counting and s.intent == "both" and s.primary == "" and s.winner == "",
    Set("A","A2").contains(s.prefix) implies s.choice == "A",
    Set("B","B2").contains(s.prefix) implies s.choice == "B",
    counting and retained implies s.winner == s.choice,
    s.batch != "" implies s.batch == s.choice,
  }
  invariant wholeBatch = counting and s.winner != "" implies Set("A","B").contains(s.winner)
  invariant exactCheckpoint = s.event == "call" and s.batch != "" implies s.local == request
  invariant checkedWrite = Set("install","ack").contains(s.event) implies copies and s.verified
  invariant finalNote = s.event == "release" implies
    active and s.ack and s.batch != "" and s.verified and copies
  observation fencedCall = s.event == "call" and s.local == "second" and s.status == "fenced"
  observation redundantCall = s.event == "call" and s.local == "first" and one
  observation overwritten = s.choice == "B" and s.prefix == "A"
  observation partialWinner = s.winner == "partial"
  observation losingCheckpoint = s.event == "call" and s.local == "WA" and s.batch == "B"
  observation earlyTally = s.event == "release" and not(s.ack)

  run opened = init.then(begin).then(dispatch("")).then(reply(true,"")).then(install).then(acknowledge)
  run calling = opened.then(begin).then(dispatch(""))
  run first = calling.then(reply(true,""))
  run both = first.then(dispatch("")).then(reply(true,""))
  run retainedBatch = both.then(compact(false))
  run written = retainedBatch.then(install).then(acknowledge).then(begin)
    .then(dispatch("")).then(reply(true,"")).then(install)
  run competing = calling.then(compete).then(reply(true,"")).expect(s.event == "refused")
    .then(restart).then(recheck).then(dispatch("")).then(reply(true,"")).then(compact(false))
    .then(install).then(acknowledge).then(begin)
  run releaseTest = written.then(acknowledge).then(release(false)).expect(s.event == "release")
  run interruptedTest = first.then(restart).then(recheck).then(dispatch("")).expect(s.local == "second")
    .then(reply(true,"")).then(restart).then(recheck).then(compact(false)).then(install)
    .then(acknowledge).then(begin).then(dispatch("")).then(reply(true,"")).then(install)
    .then(acknowledge).then(release(false)).expect(s.event == "release" and s.batch == "A")
  run beforeAppendTest = calling.then(restart).then(dispatch("")).expect(s.local == "first")
    .then(reply(true,"")).then(restart).then(dispatch("")).expect(s.event == "refused")
  run retainedTest = retainedBatch.then(restart).then(install).expect(s.event == "refused")
    .then(recheck).then(install).then(rollback).then(acknowledge).expect(s.event == "refused")
    .then(install).then(acknowledge).expect(s.batch == "A")
  run raceTest = competing.then(dispatch("")).expect(s.local == "WB")
    .then(reply(true,"")).then(install).then(acknowledge).then(release(false)).expect(s.event == "release")
  run fenceTest = first.then(stop("fenced")).then(dispatch("")).expect(s.event == "refused")
  run delayedTest = first.then(dispatch("")).then(stop("fenced")).then(reply(true,""))
    .expect(s.event == "refused" and s.prefix == "A")
  run invalidTest = first.then(dispatch("")).then(reply(false,"")).expect(s.prefix == "A")
    .then(dispatch("")).expect(s.local == "second")
  run missingTest = written.then(acknowledge).then(stop("missing")).then(release(false))
    .expect(s.event == "refused")
  run rollbackTest = written.then(acknowledge).then(rollback).then(install).expect(s.event == "refused")
    .then(release(false)).expect(s.event == "refused")
  run onceTest = first.then(stop("fenced")).then(dispatch("once")).expect(fencedCall)
  run redundantTest = first.then(restart).then(dispatch("once")).expect(redundantCall)
  run overwriteTest = calling.then(compete).then(reply(true,"overwrite")).expect(overwritten)
  run partialTest = first.then(compact(true)).expect(partialWinner)
  run staleTest = competing.then(dispatch("stale")).expect(losingCheckpoint)
  run earlyTest = written.then(release(true)).expect(earlyTally)
}
