// -*- mode: Bluespec; -*-

/// Proposed custody policy for finalize.ts through the voting close only.
/// Start after guarded freeze. "freeze" and "voting" denote exact framed
/// requests including pins, frozen head, mode, stage and payload. The first
/// returns a literal marker. X and Y denote different valid randomized
/// replies to the second. Only the independent authority survives rollback.
/// One writer, one outstanding call, no progress or cryptographic claims.
module guardedClose {
  type State = {
    stage: str, intent: str, winner: str, primary: str, sentinel: bool,
    waiting: str, status: str, event: str, canvass: str,
  }
  var s: State
  action init = s' = {
    stage: "freeze", intent: "", winner: "", primary: "", sentinel: false,
    waiting: "", status: "active", event: "init", canvass: "",
  }
  val quiet = { ...s, canvass: "" }
  val refused = { ...quiet, event: "refused" }
  val live = s.status == "active"
  val predecessor = s.stage == "freeze" or s.sentinel
  val work = live and predecessor and s.stage != "done"
  pure def verified(request: str, reply: str): bool =
    (request == "freeze" and reply == "1") or
    (request == "voting" and Set("X","Y").contains(reply))
  pure def derived(row: str): str = if (row == "X") "CX" else "CY"
  val checked = verified(s.intent, s.winner)
  val copies = checked and s.primary == s.winner

  // Intent is a durable compare-and-swap. Retrying it cannot replace a
  // chosen response or skip a stage. The sentinel never calls a signer.
  action begin(q: str): bool =
    s' = if (work and s.stage == q and s.winner == "" and
             (s.intent == "" or s.intent == q))
      { ...quiet, intent: q, event: "intent" } else refused
  action issue(q: str, skipIntent: bool): bool = all {
    s.waiting == "",
    s' = if (work and s.stage == "voting" and s.winner == "" and
             (skipIntent or (q == "voting" and q == s.intent)))
      { ...quiet, waiting: q, event: "sign" } else refused,
  }
  // A lost reply leaves only the request. A returned candidate is checked
  // before it becomes the immutable independent winner for this stage.
  action choose(reply: str, trustReply: bool): bool = {
    val returned = { ...quiet, waiting: "" }
    all {
      s.stage == "freeze" or s.waiting != "",
      s' = if (work and s.intent == s.stage and s.winner == "" and
               (s.stage == "freeze" or s.waiting == s.intent) and
               (verified(s.intent,reply) or (trustReply and s.stage == "voting")))
        { ...returned, winner: reply, event: "winner" }
        else { ...returned, event: "refused" },
    }
  }
  // Revalidate independently stored bytes before installing or resuming.
  // A conflicting local winner is never overwritten, even if also valid.
  action install =
    s' = if (work and checked and (s.primary == "" or s.primary == s.winner))
      { ...quiet, primary: s.winner, event: "install" } else refused
  action acknowledge =
    s' = if (work and copies)
      (if (s.stage == "freeze")
        { ...quiet, stage: "voting", sentinel: true, intent: "", winner: "",
          primary: "", event: "sentinel" }
       else { ...quiet, stage: "done", event: "ack" })
      else refused
  // The next statement depends on the exact voting row, not just its
  // validity or the frozen history. This step never signs the canvass.
  action advance(headOnly: bool): bool =
    s' = if (live and s.stage == "done" and (headOnly or (s.sentinel and copies)))
      { ...quiet, canvass: derived(s.winner), event: "advance" } else refused

  action restart = s' = { ...quiet, waiting: "", event: "restart" }
  action rollback = all {
    s.primary != "",
    s' = { ...quiet, primary: "", waiting: "", event: "rollback" },
  }
  action loseSentinel = all {
    s.sentinel,
    s' = { ...quiet, primary: "", sentinel: false, waiting: "", event: "lost-sentinel" },
  }
  action substitute = all {
    s.intent == "voting", copies,
    s' = { ...quiet, primary: if (s.winner == "X") "Y" else "X", event: "conflict" },
  }
  // A fence or loss of the underlying freeze stops the writer permanently.
  action status(mode: str): bool = all {
    s.status == "active" or s.status == "offline",
    s' = { ...quiet, status: mode, event: "status" },
  }

  action attempt(weak: str): bool = any {
    { nondet q = Set("freeze","voting","rival").oneOf()
      any { begin(q), issue(q,weak == "noIntent") } },
    { nondet reply = Set("1","X","Y","bad").oneOf()
      choose(reply,weak == "trustReply") },
    install, acknowledge, advance(weak == "headOnly"), restart, rollback, loseSentinel, substitute,
    status("active"), status("offline"), status("fenced"), status("lost-freeze"),
  }
  action step = attempt("")
  action stepNoIntent = attempt("noIntent")
  action stepTrustReply = attempt("trustReply")
  action stepHeadOnly = attempt("headOnly")

  invariant currentWriter = Set("intent","sign","winner","install","sentinel","ack","advance")
    .contains(s.event) implies live
  invariant exactIntent = s.waiting != "" implies s.intent == s.waiting and s.intent == "voting"
  invariant noReissue = s.waiting != "" implies s.winner == "" and s.stage == "voting"
  invariant verifiedWinner = s.winner != "" implies checked
  invariant matchingWrite = Set("install","ack").contains(s.event) implies copies and predecessor
  invariant orderedStages = s.stage == "done" implies s.intent == "voting" and checked
  invariant linkedCanvass = s.canvass != "" implies
    s.stage == "done" and s.sentinel and copies and s.canvass == derived(s.primary)
  observation missingIntent = s.event == "sign" and s.waiting == "voting" and s.intent == ""
  observation rivalRelease = s.event == "sign" and s.waiting == "rival" and s.intent == "voting"
  observation badWinner = s.event == "winner" and s.winner == "bad"
  observation lostWinner = s.event == "advance" and s.sentinel and s.primary == ""
  observation substitutedWinner = s.event == "advance" and s.primary != "" and s.primary != s.winner

  run opened = init.then(begin("freeze")).then(choose("1",false)).then(install).then(acknowledge)
  run requested = opened.then(begin("voting")).then(issue("voting",false))
  run chosen = requested.then(choose("X",false))
  run completed = chosen.then(install).then(acknowledge)
  run orderTest = init.then(begin("voting")).expect(s.event == "refused")
    .then(begin("freeze")).then(issue("freeze",false)).expect(s.event == "refused")
    .then(choose("1",false)).then(restart).then(acknowledge).expect(s.event == "refused")
    .then(install).then(acknowledge).then(issue("voting",false)).expect(s.event == "refused")
    .then(begin("voting")).then(issue("rival",false)).expect(s.event == "refused")
  run lostResponseTest = requested.then(restart).then(begin("rival")).expect(s.event == "refused")
    .then(issue("voting",false)).then(choose("bad",false)).expect(s.winner == "")
    .then(issue("voting",false)).then(choose("Y",false)).then(install).then(acknowledge)
    .then(advance(false)).expect(s.canvass == "CY")
  run retainedRetryTest = chosen.then(restart).then(issue("voting",false)).expect(s.event == "refused")
    .then(install).then(rollback).then(acknowledge).expect(s.event == "refused")
    .then(install).then(acknowledge).then(restart).then(advance(false)).expect(s.canvass == "CX")
  run rollbackTest = completed.then(rollback).then(install).expect(s.event == "refused")
    .then(issue("voting",false)).expect(s.event == "refused")
    .then(advance(false)).expect(s.event == "refused" and s.winner == "X")
  run conflictTest = chosen.then(install).then(substitute).then(install).expect(s.event == "refused")
    .then(acknowledge).expect(s.event == "refused" and s.primary == "Y" and s.winner == "X")
  run sentinelTest = completed.then(loseSentinel).then(advance(false)).expect(s.event == "refused")
  run fenceTest = requested.then(status("fenced")).then(choose("X",false))
    .expect(s.event == "refused" and s.winner == "")
  run outageTest = chosen.then(status("offline")).then(install).expect(s.event == "refused")
    .then(status("active")).then(install).then(acknowledge).then(status("lost-freeze"))
    .then(advance(false)).expect(s.event == "refused")
  run noIntentTest = opened.then(issue("voting",true)).expect(missingIntent)
  run rivalTest = opened.then(begin("voting")).then(issue("rival",true)).expect(rivalRelease)
  run trustReplyTest = requested.then(choose("bad",true)).expect(badWinner)
  run headOnlyTest = completed.then(rollback).then(advance(true)).expect(lostWinner)
  run substitutedTest = completed.then(substitute).then(advance(true)).expect(substitutedWinner)
}
