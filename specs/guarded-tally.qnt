// -*- mode: Bluespec; -*-

/// Final three stages of a guarded tally. One acknowledged verified close,
/// one external guardian packet, two ordered count statements, one writer.
/// A and B are distinct valid complete batches. The authority is immutable
/// across a primary restore. Validation and exact request equality are abstract.
module guardedTally {
  type State = {
    guardians: bool, batch: str, intent: str, local: str, winner: str,
    verified: bool, primary: str, ack: bool, status: str, event: str,
  }
  var s: State
  action init = s' = {
    guardians: false, batch: "", intent: "", local: "", winner: "",
    verified: false, primary: "", ack: false, status: "active", event: "init",
  }
  val active = s.status == "active"
  val counting = s.guardians and s.batch == ""
  val request = if (not(s.guardians)) "closed" else if (counting) "both"
    else if (s.batch == "A") "WA" else "WB"
  val response = if (not(s.guardians)) "G" else if (counting) "A" else "N"
  val retained = s.winner == response or (counting and s.winner == "B")
  val copies = retained and s.primary == s.winner
  val refused = { ...s, event: "refused" }
  action begin = s' = if (active and s.intent == "")
    { ...s, intent: request, event: "intent" } else refused

  // One durable intent covers BOTH rows. Check the writer and any racing
  // batch again before the second callback, even if the first succeeded.
  action dispatch(weak: str): bool = all {
    s.local == "" or s.local == "one",
    s' = if (s.intent == request and ((active and s.winner == "") or
            (weak == "once" and s.local == "one")))
      { ...s, event: "call", local:
        if (not(s.guardians)) "guardian"
        else if (counting) (if (s.local == "") "first" else "second")
        else if (weak == "stale") "WA" else request }
      else refused,
  }
  // Discard a delayed or invalid reply. The first row is volatile, with no
  // claim of signature authorization until the complete batch passes Lean.
  action reply(valid: bool, weak: str): bool = all {
    not(Set("","one").contains(s.local)),
    s' = if (not(active) or not(valid) or s.winner != "" or
             (s.batch != "" and s.local != request))
      { ...refused, local: "" }
      else if (s.local == "first" and weak != "partial")
        { ...s, local: "one", event: "received" }
      else { ...s, local: "", winner: if (s.local == "first") "partial" else response,
             verified: true, event: "retain" },
  }
  action compete = all {
    active, s.local == "one", s.winner == "",
    s' = { ...s, winner: "B", event: "race" },
  }
  action recheck = s' = if (active and retained and s.local == "")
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

  action restart = s' = { ...s, local: "", verified: false, event: "restart" }
  action rollback = all {
    s.primary != "",
    s' = { ...s, primary: "", event: "rollback" },
  }
  action stop(reason: str): bool = all {
    active,
    s' = { ...s, status: reason, event: "stop" },
  }
  action attempt(weak: str): bool = any {
    begin, dispatch(weak), reply(true,weak), reply(false,weak), compete,
    recheck, install, acknowledge, release(weak == "early"), restart, rollback,
    stop("fenced"), stop("missing"),
  }
  action step = attempt("")
  action stepOnce = attempt("once")
  action stepPartial = any { step, reply(true,"partial") }
  action stepStale = any { step, dispatch("stale") }
  action stepEarly = attempt("early")

  invariant eachCall = s.event == "call" implies active and s.winner == "" and s.intent == request
  invariant currentReply = Set("received","retain","install","advance","ack").contains(s.event) implies active
  invariant wholeBatch = counting and s.winner != "" implies Set("A","B").contains(s.winner)
  invariant exactCheckpoint = s.event == "call" and s.batch != "" implies s.local == request
  invariant checkedWrite = Set("install","ack").contains(s.event) implies copies and s.verified
  invariant finalNote = s.event == "release" implies
    active and s.ack and s.batch != "" and s.verified and copies
  observation fencedCall = s.event == "call" and s.local == "second" and s.status == "fenced"
  observation redundantCall = s.event == "call" and s.local == "second" and s.winner == "B"
  observation partialWinner = s.winner == "partial"
  observation losingCheckpoint = s.event == "call" and s.local == "WA" and s.batch == "B"
  observation earlyTally = s.event == "release" and not(s.ack)

  run opened = init.then(begin).then(dispatch("")).then(reply(true,"")).then(install).then(acknowledge)
  run first = opened.then(begin).then(dispatch("")).then(reply(true,""))
  run retainedBatch = first.then(dispatch("")).then(reply(true,""))
  run written = retainedBatch.then(install).then(acknowledge).then(begin)
    .then(dispatch("")).then(reply(true,"")).then(install)
  run competing = first.then(compete).then(restart).then(recheck).then(install).then(acknowledge).then(begin)
  run releaseTest = written.then(acknowledge).then(release(false)).expect(s.event == "release")
  run interruptedTest = first.then(restart).then(dispatch("")).expect(s.local == "first")
    .then(reply(true,"")).then(dispatch("")).then(reply(true,"")).then(restart)
    .then(install).expect(s.event == "refused").then(recheck).then(install)
    .then(rollback).then(acknowledge).expect(s.event == "refused")
    .then(install).then(acknowledge).expect(s.batch == "A")
  run raceTest = competing.then(dispatch("")).expect(s.local == "WB")
    .then(reply(true,"")).then(install).then(acknowledge).then(release(false)).expect(s.event == "release")
  run fenceTest = first.then(stop("fenced")).then(dispatch("")).expect(s.event == "refused")
  run delayedTest = first.then(dispatch("")).then(stop("fenced")).then(reply(true,""))
    .expect(s.event == "refused" and s.winner == "")
  run invalidTest = first.then(dispatch("")).then(reply(false,"")).expect(s.winner == "")
    .then(dispatch("")).expect(s.local == "first")
  run missingTest = written.then(acknowledge).then(stop("missing")).then(release(false))
    .expect(s.event == "refused")
  run rollbackTest = written.then(acknowledge).then(rollback).then(install).expect(s.event == "refused")
    .then(release(false)).expect(s.event == "refused")
  run onceTest = first.then(stop("fenced")).then(dispatch("once")).expect(fencedCall)
  run redundantTest = first.then(compete).then(dispatch("once")).expect(redundantCall)
  run partialTest = opened.then(begin).then(dispatch("")).then(reply(true,"partial")).expect(partialWinner)
  run staleTest = competing.then(dispatch("stale")).expect(losingCheckpoint)
  run earlyTest = written.then(release(true)).expect(earlyTally)
}
