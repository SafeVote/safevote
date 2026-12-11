// -*- mode: Bluespec; -*-

/// Downstream custody after guarded-close.qnt. One frozen election, mode,
/// active writer and acknowledged voting winner X or Y. Each request names
/// its exact predecessors. A and B are distinct verified replies *to that
/// request*. The authority never rolls back. One other caller can win the
/// same request before our checked A is saved. No key or liveness model.
module guardedCanvass {
  type State = {
    vote: str, canvass: str, missing: str, intent: str, winner: str,
    primary: str, ack: bool, local: str, sent: str, event: str,
  }
  var s: State
  action init = s' = {
    vote: "", canvass: "", missing: "", intent: "", winner: "",
    primary: "", ack: false, local: "", sent: "", event: "init",
  }
  action voted(row: str): bool = all {
    s.vote == "",
    s' = { ...s, vote: row, event: "voted" },
  }
  val witness = s.canvass != ""
  val predecessors = s.vote != "" and s.missing == ""
  val request = if (not(witness)) (if (s.vote == "X") "CX" else "CY")
    else if (s.vote == "X") (if (s.canvass == "A") "WXA" else "WXB")
    else (if (s.canvass == "A") "WYA" else "WYB")
  val retained = s.winner != "" and s.intent == request
  val checked = retained and s.local == s.winner
  val copies = retained and s.primary == s.winner
  val quiet = { ...s, sent: "" }
  val refused = { ...quiet, event: "refused" }

  // An exact durable intent precedes release. A restart after saving the
  // intent but before receiving a reply permits the same call again.
  action begin = s' = if (predecessors and s.winner == "" and s.intent == "")
    { ...quiet, intent: request, event: "intent" } else refused
  action sign(q: str, weak: str): bool =
    s' = if ((predecessors or weak == "skip") and s.intent != "" and
             (q == s.intent or weak == "rival") and s.winner == "" and s.local == "")
      { ...quiet, sent: q, local: "waiting", event: "sign" } else refused
  // A valid local response may lose to a different verified response.
  // Validation of A does not cover B, even under the same request.
  action save(reply: str): bool = all {
    s.local == "waiting",
    s' = if (predecessors and reply != "bad")
      { ...quiet, winner: reply, local: "A", event: "retain" }
      else { ...refused, local: "" },
  }
  action recheck = s' = if (predecessors and retained)
    { ...quiet, local: s.winner, event: "verify" } else refused
  action install(cached: bool): bool =
    s' = if (predecessors and retained and (checked or cached) and not(s.ack)
             and (s.primary == "" or s.primary == s.winner))
      { ...quiet, primary: s.winner, event: "install" } else refused
  // Reread after the primary commit. An acknowledged canvass row becomes
  // part of the immutable context for the witness request.
  action acknowledge =
    s' = if (predecessors and copies and checked and not(s.ack))
      (if (witness) { ...quiet, ack: true, event: "ack" }
       else { ...quiet, canvass: s.winner, intent: "", winner: "",
              primary: "", local: "", event: "canvass" })
      else refused
  // The verified close denotes checkClose(history, vote, canvass, note).
  action release(early: bool): bool =
    s' = if (witness and predecessors and copies and checked and (s.ack or early))
      { ...quiet, event: "release" } else refused

  action restart = s' = { ...quiet, local: "", event: "restart" }
  action rollback = all {
    s.primary != "",
    s' = { ...quiet, primary: "", event: "rollback" },
  }
  action lose(row: str): bool = all {
    predecessors, row == "vote" or witness,
    s' = { ...quiet, missing: row, event: "lost" },
  }
  action attempt(weak: str): bool = any {
    voted("X"), voted("Y"), begin,
    sign(request,weak), sign("CX",weak), sign("WXA",weak),
    save("A"), save("B"), save("bad"), recheck, install(weak == "cached"),
    acknowledge, release(weak == "early"), restart, rollback, lose("vote"), lose("canvass"),
  }
  action step = attempt("")
  action stepRival = attempt("rival")
  action stepCached = attempt("cached")
  action stepSkip = attempt("skip")
  action stepEarly = attempt("early")

  invariant exactRequest = s.sent != "" implies s.sent == s.intent and s.sent == request
  invariant beforeWinner = s.sent != "" implies s.intent != "" and s.winner == ""
  invariant validChain = s.winner != "" implies retained and Set("A","B").contains(s.winner)
  invariant currentRows = Set("intent","sign","retain","verify","install","canvass","ack","release")
    .contains(s.event) implies predecessors
  invariant revalidated = s.event == "install" implies checked and copies
  invariant completeClose = s.event == "release" implies witness and copies and checked and s.ack
  observation wrongVotingRow = s.sent == "CX" and s.intent == "CY"
  observation wrongCanvassRow = s.sent == "WXA" and s.intent == "WXB"
  observation lostRace = s.event == "install" and s.local == "A" and s.winner == "B"
  observation uncheckedRetry = s.event == "install" and s.local == ""
  observation absentCanvass = s.event == "sign" and s.missing == "canvass"
  observation prematureClose = s.event == "release" and not(s.ack)

  run started = init.then(voted("X")).then(begin).then(sign("CX",""))
  run raced = started.then(save("B"))
  run canvassed = raced.then(recheck).then(install(false)).then(acknowledge)
  run witnessing = canvassed.then(begin).then(sign("WXB",""))
  run committed = witnessing.then(save("A")).then(install(false))
  run completed = committed.then(acknowledge)
  run releaseTest = witnessing.then(save("B")).then(restart).then(recheck).then(install(false))
    .then(acknowledge).then(release(false)).expect(s.event == "release" and s.winner == "B")
  run raceTest = raced.then(install(false)).expect(s.event == "refused")
    .then(recheck).then(install(false)).then(acknowledge).then(begin)
    .then(sign("WXA","")).expect(s.event == "refused")
    .then(sign("WXB","")).then(save("B")).then(install(false)).expect(s.event == "refused")
    .then(recheck).then(install(false)).then(release(false)).expect(s.event == "refused")
    .then(acknowledge).then(release(false)).expect(s.event == "release" and s.winner == "B")
  run retryTest = init.then(voted("Y")).then(begin).then(sign("CX","")).expect(s.event == "refused")
    .then(sign("CY","")).then(save("bad")).expect(s.winner == "")
    .then(sign("CY","")).then(restart).then(sign("CY","")).then(save("A"))
    .then(install(false)).then(acknowledge).then(begin).then(sign("WYA","")).then(save("A"))
    .then(restart).then(sign("WYA","")).expect(s.event == "refused")
    .then(install(false)).expect(s.event == "refused").then(recheck).then(install(false))
    .then(rollback).then(acknowledge).expect(s.event == "refused")
    .then(install(false)).then(acknowledge).then(restart).then(release(false)).expect(s.event == "refused")
    .then(recheck).then(release(false)).expect(s.event == "release" and s.vote == "Y")
  run lostVoteTest = started.then(lose("vote")).then(save("A")).expect(s.event == "refused")
  run lostCanvassTest = completed.then(lose("canvass")).then(release(false)).expect(s.event == "refused")
  run lostNoteTest = completed.then(rollback).then(install(false)).expect(s.event == "refused")
    .then(release(false)).expect(s.event == "refused")
  run wrongVotingTest = init.then(voted("Y")).then(begin).then(sign("CX","rival")).expect(wrongVotingRow)
  run wrongCanvassTest = canvassed.then(begin).then(sign("WXA","rival")).expect(wrongCanvassRow)
  run staleCandidateTest = raced.then(install(true)).expect(lostRace)
  run noRecheckTest = witnessing.then(save("A")).then(restart).then(install(true)).expect(uncheckedRetry)
  run skipTest = canvassed.then(begin).then(lose("canvass")).then(sign("WXB","skip")).expect(absentCanvass)
  run earlyTest = committed.then(release(true)).expect(prematureClose)
}
