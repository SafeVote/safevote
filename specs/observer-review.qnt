// One election, office key, observer identity and source. Each name denotes
// the exact approval bytes. A and Alt sign one decision in different envelopes.
// All except Bad pass the office, notice, key and signed sample checks.
// R is authenticated externally. The CLI neither stores nor advances this pin.
module observerReview {
  pure def revision(x: str): int =
    if (x == "R") 1 else if (Set("A","Alt","B","Bad").contains(x)) 2 else 3
  pure def parent(x: str): str =
    if (revision(x) == 2) "R" else if (x == "C") "A" else if (x == "D") "Alt"
    else if (x == "E") "B" else ""
  pure def follows(prior: str, x: str, loose: bool): bool =
    x != "Bad" and revision(x) == revision(prior) + 1 and (loose or parent(x) == prior)

  type State = {
    pin: str, reviewed: str, stopped: bool,
    // Only the environment knows which valid sibling or successor it hid.
    hidden: str,
    // Observations for checking transitions, never inputs to decisions.
    prior: str, event: str, delivered: str,
  }
  var s: State
  action init = s' = { pin: "R", reviewed: "", stopped: false, hidden: "",
    prior: "R", event: "start", delivered: "" }
  def report(event: str): State =
    { ...s, prior: s.pin, event: event, delivered: "" }

  // A successful review is evidence for a separate, serialized decision.
  // Another reviewer may advance the register first, invalidating our result.
  action review(x: str, loose: bool): bool =
    s' = if (follows(s.pin,x,loose))
      { ...report("review"), reviewed: x, hidden: if (s.hidden == x) "" else s.hidden }
      else report("reject")
  action retain(loose: bool): bool = all {
    s.reviewed != "",
    s' = if (not(s.stopped) and follows(s.pin,s.reviewed,loose))
      { ...report("advance"), pin: s.reviewed, reviewed: "" } else report("reject"),
  }
  action peer = all {
    s.pin == "R", not(s.stopped),
    s' = { ...report("advance"), pin: "B" },
  }
  action restart = s' = { ...report("restart"), reviewed: "" }

  // Compare two candidates from the independently retained R, even if one
  // has already been pinned. The decision to pause is the reviewer's rule.
  action compare(x: str): bool = {
    val valid = follows("R","A",false) and follows("R",x,false)
    val outcome = if (not(valid)) "reject" else if (x == "A") "same-approval"
      else if (x == "Alt") "same-statement" else "signed-disagreement"
    s' = { ...report(outcome), stopped: s.stopped or (valid and x != "A"),
      hidden: if (valid and s.hidden == x) "" else s.hidden }
  }

  action distribute(x: str, loose: bool): bool =
    s' = if (not(s.stopped) and x != "Bad" and revision(s.pin) == revision(x) and
             (loose or x == s.pin))
      { ...report("send"), delivered: x } else report("reject")
  action withhold(x: str): bool = all {
    s.pin == "A", s.hidden == "", not(s.stopped),
    s' = { ...report("hide"), hidden: x },
  }
  action exercise(link: bool, digest: bool): bool = {
    nondet x = Set("R","A","Alt","B","C","D","E","Bad").oneOf()
    any {
      review(x,link), retain(link), peer, restart, compare(x), distribute(x,digest),
      withhold("B"), withhold("C"),
    }
  }
  action step = exercise(false,false)
  action stepRevision = exercise(true,false)
  action stepDigest = exercise(false,true)

  invariant continuity = s.event == "advance" implies parent(s.pin) == s.prior
  invariant exactReview = s.event == "review" implies parent(s.reviewed) == s.pin
  invariant readOnly = s.event != "advance" implies s.pin == s.prior
  invariant paused = s.stopped implies s.event != "advance" and s.event != "send"
  invariant exactCopy = s.event == "send" implies s.delivered == s.pin
  observation hiddenSibling = s.hidden == "B" and s.delivered == "A"
  observation hiddenUpdate = s.hidden == "C" and s.delivered == "A"
  observation switched = s.prior == "A" and s.pin == "D"
  observation substituted = s.pin == "A" and s.delivered == "B"

  run chosen = init.then(review("A",false)).then(retain(false))
  run rotationTest = chosen.then(restart).then(review("C",false)).then(retain(false))
    .then(distribute("C",false)).expect(s.delivered == "C")
  run invalidTest = init.then(review("R",false)).expect(s.event == "reject")
    .then(review("C",false)).expect(s.event == "reject")
    .then(compare("Bad")).expect(s.event == "reject")
    .then(compare("C")).expect(s.event == "reject" and s.pin == "R")
  run forkTest = init.then(review("A",false)).then(review("B",false))
    .expect(s.reviewed == "B" and s.pin == "R").then(compare("B"))
    .expect(s.event == "signed-disagreement").then(retain(false)).expect(s.event == "reject")
  run alternateTest = chosen.then(review("D",false)).expect(s.event == "reject")
    .then(compare("Alt")).expect(s.event == "same-statement" and s.stopped)
  run duplicateTest = chosen.then(compare("A")).expect(s.event == "same-approval" and not(s.stopped))
    .then(distribute("B",false)).expect(s.event == "reject")
  run delayedTest = init.then(review("A",false)).then(peer).then(retain(false))
    .expect(s.pin == "B" and s.event == "reject")
  run siblingTest = chosen.then(withhold("B")).then(distribute("A",false)).expect(hiddenSibling)
    .then(compare("B")).then(restart).then(distribute("A",false)).expect(s.event == "reject")
  run withheldTest = chosen.then(withhold("C")).then(distribute("A",false)).expect(hiddenUpdate)
    .then(review("C",false)).then(retain(false)).then(distribute("A",false))
    .expect(s.pin == "C" and s.event == "reject")
  run revisionOnlyTest = chosen.then(review("D",true)).then(retain(true)).expect(switched)
  run missingDigestTest = chosen.then(distribute("B",true)).expect(substituted)
}
