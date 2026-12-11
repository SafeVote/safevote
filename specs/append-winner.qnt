// One original guarded writer, one exact pending reservation and up to two
// concurrent witness calls. X and Y are distinct, independently verified
// notes for the same extension of the same original history. Pins, authority
// identity, clocks and position are fixed. "altered" changes the credential.
// The effective writer fence and the latest independent journal are trusted.
// No database restore, key-side grant, automatic repair or receipt is modeled.
module appendWinner {
  type State = {
    owner: str, phase: str, slot: str, waiting: int, winner: str,
    primary: str, first: str, event: str,
  }
  var s: State
  action init = s' = {
    owner: "old", phase: "pending", slot: "exact", waiting: 0, winner: "",
    primary: "", first: "", event: "reserved",
  }
  pure def valid(note: str): bool = note == "X" or note == "Y"
  val pending = s.phase == "pending"
  val active = s.owner == "old"
  val exact = s.slot == "exact"
  val uncommitted = pending and s.primary == ""
  val refused = { ...s, event: "refused" }

  // In-flight work may finish after a fence or after another response wins.
  // A crash before retention can lose every reply. A later call is allowed.
  action dispatch(repeat: bool): bool = all {
    s.waiting < 2,
    s' = if (active and exact and uncommitted and (s.winner == "" or repeat))
      { ...s, waiting: s.waiting + 1, event: "call" } else refused,
  }
  action restart = s' = { ...s, waiting: 0, event: "restart" }

  // Verification precedes the locked comparison. Saving a note does not
  // advance the reservation serial. A second caller must compare the winner
  // bytes too. "first" only observes the first successful save.
  action retain(note: str, weak: str): bool = {
    val returned = { ...s, waiting: s.waiting - 1 }
    all {
      s.waiting > 0,
      s' = if (uncommitted and exact and (active or weak == "stale") and
               (valid(note) or weak == "unchecked") and
               (s.winner == "" or s.winner == note or weak == "serial"))
        { ...returned, winner: note, first: if (s.first == "") note else s.first,
          event: "save" }
        else { ...returned, event: "refused" },
    }
  }

  // Includes a retry after the primary transaction failed. Recheck the
  // saved note against the present original request. Never rebuild a slot.
  action install(headOnly: bool): bool =
    s' = if (active and uncommitted and valid(s.winner) and
             (exact or (headOnly and s.slot == "altered")))
      { ...s, primary: s.winner, event: "install" } else refused
  // Abstract the successful postcommit checks of appendAck. A second
  // valid note under the very same checkpoint is still a different result.
  action acknowledge(headOnly: bool): bool =
    s' = if (active and pending and exact and valid(s.primary) and
             (s.primary == s.winner or headOnly))
      { ...s, phase: "ack", event: "ack" } else refused
  action reserveNext =
    s' = if (active and s.phase == "ack")
      { ...s, phase: "next", winner: "", event: "next" } else refused

  action fence = all {
    active, s.phase != "next",
    s' = { ...s, owner: "", event: "fence" },
  }
  // Stop at transfer. Old callbacks can still arrive after promotion.
  action promote(stale: bool): bool =
    s' = if (s.owner == "" and exact and
             ((uncommitted and (s.winner == "" or stale)) or s.phase == "ack"))
      { ...s, owner: "new", event: "promote" } else refused
  action damage(slot: str): bool = all {
    uncommitted, s.winner != "", exact,
    s' = { ...s, slot: slot, event: "damage" },
  }
  action substitute = all {
    pending, s.primary != "", s.primary == s.winner,
    s' = { ...s, primary: if (s.winner == "X") "Y" else "X", event: "substitute" },
  }

  action attempt(weak: str): bool = any {
    dispatch(weak == "repeat"), restart,
    { nondet note = Set("X","Y","bad").oneOf()
      retain(note, weak) },
    install(weak == "head"), acknowledge(weak == "head"), reserveNext,
    fence, promote(weak == "stale"), damage("altered"), damage("missing"), substitute,
  }
  action step = attempt("")
  action stepSerial = attempt("serial")
  action stepRepeat = attempt("repeat")
  action stepUnchecked = attempt("unchecked")
  action stepHead = attempt("head")
  action stepStale = attempt("stale")

  invariant immutableWinner = if (s.phase == "next") s.winner == "" else s.winner == s.first
  invariant verifiedWinner = s.winner == "" or valid(s.winner)
  invariant noRedispatch = s.event == "call" implies s.winner == ""
  invariant exactEvidence = Set("install","ack").contains(s.event) implies
    exact and valid(s.winner) and s.primary == s.winner
  invariant currentWriter = Set("call","save","install","ack","next").contains(s.event) implies active
  invariant safePromotion = s.owner == "new" and pending implies s.winner == ""
  observation overwritten = s.event == "save" and s.winner != s.first
  observation calledAgain = s.event == "call" and s.winner != ""
  observation unverified = s.winner == "bad"
  observation changedCredential = s.event == "install" and not(exact)
  observation changedNote = s.event == "ack" and s.primary != s.winner
  observation fencedSave = s.event == "save" and s.owner == ""
  observation carriedPending = s.event == "promote" and pending and s.winner != ""

  run request = init.then(dispatch(false))
  run chosen = request.then(retain("X",""))
  run race = request.then(dispatch(false)).then(retain("X",""))
  run committed = chosen.then(install(false))
  run lostTest = request.then(restart).then(dispatch(false)).then(retain("Y",""))
    .then(install(false)).expect(s.primary == "Y")
  run retryTest = chosen.then(restart).then(dispatch(false)).expect(s.event == "refused")
    .then(install(false)).then(restart).then(acknowledge(false)).expect(s.winner == "X")
    .then(reserveNext).expect(s.event == "next" and s.winner == "")
  run concurrentTest = race.then(retain("Y","")).expect(s.event == "refused")
    .then(install(false)).expect(s.primary == "X")
  run duplicateTest = race.then(retain("X","")).expect(s.event == "save" and s.winner == "X")
  run invalidTest = request.then(retain("bad","")).expect(s.winner == "" and s.event == "refused")
  run missingTest = chosen.then(damage("missing")).then(install(false)).expect(s.event == "refused")
  run credentialTest = chosen.then(damage("altered")).then(install(false)).expect(s.event == "refused")
  run noteTest = committed.then(substitute).then(acknowledge(false)).expect(s.event == "refused")
  run delayedTest = request.then(fence).then(promote(false)).then(retain("X",""))
    .expect(s.owner == "new" and s.event == "refused" and s.winner == "")
  run blockedTest = chosen.then(fence).then(install(false)).expect(s.event == "refused")
    .then(promote(false)).expect(s.event == "refused" and s.winner == "X")
  run transferTest = committed.then(acknowledge(false)).then(fence).then(promote(false))
    .expect(s.owner == "new" and s.winner == "X")
  run serialTest = race.then(retain("Y","serial")).expect(overwritten)
  run repeatTest = chosen.then(dispatch(true)).expect(calledAgain)
  run uncheckedTest = request.then(retain("bad","unchecked")).expect(unverified)
  run headTest = chosen.then(damage("altered")).then(install(true)).expect(changedCredential)
  run rivalTest = committed.then(substitute).then(acknowledge(true)).expect(changedNote)
  run staleTest = request.then(fence).then(retain("X","stale")).expect(fencedSave)
  run promoteTest = chosen.then(fence).then(promote(true)).expect(carriedPending)
}
