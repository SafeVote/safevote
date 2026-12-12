// §8.2–8.4. This is the trial order, inventory and pair of reviewers in
// tests/private-canvass.ts. Each name stands for one authenticated tracker,
// handle or signed row. The public checker cannot read the private inventory.
module channelPrecedence {
  pure val order = ["provisional", "remote", "mail", "backup", "in-person"]
  pure val books = Set("west-1", "east-1", "west-2", "provisional")
  pure val latest = Set("east-1", "west-2") // West's signed reissue voided revision 1.
  pure val verdicts = Set("approve", "reject")
  type Ruling = { handle: str, status: str, reason: str }
  pure val noRuling = { handle: "", status: "", reason: "" }
  pure val barWest = { handle: "west", status: "not-counted", reason: "reason.other-channel" }
  pure val barEast = { ...barWest, handle: "east" }
  pure val ineligibleWest = { ...barWest, reason: "reason.ineligible" }
  pure val acceptWest = { handle: "west", status: "accepted", reason: "reason.eligible" }
  pure val rulings = Set(barWest, barEast, ineligibleWest, acceptWest)

  // No other private channel has a return in these books. Only two agreeing
  // reviews can settle the provisional return; approved provisional outranks remote.
  pure def privateWinners(review: str): Set[str] =
    if (review == "approve") Set("east-1", "provisional") else latest
  pure def officeRow(review: str): Ruling =
    if (review == "approve") barWest else acceptWest
  // Last signed handle ruling before close, applied to the public remote ballots.
  pure def publicWinners(row: Ruling): Set[str] =
    if (row.status != "not-counted") latest
    else if (row.handle == "west") latest.exclude(Set("west-2"))
    else latest.exclude(Set("east-1"))

  // East keeps its selected header, but the amendment voided its city
  // part. Only West revision 2 contributes a city group, [no=0,yes=1].
  pure def cityGroup(sources: Set[str]): str =
    if (sources.contains("west-2")) "yes" else "empty"

  type State = {
    pinnedReview: str, proposed: Ruling, privateSelection: Set[str],
    currentRow: Ruling, closeRow: Ruling, verifiedSources: Set[str], verifiedCount: int,
    verifiedCity: str, officeVerdict: str,
  }
  var s: State
  action init = s' = { pinnedReview: "", proposed: noRuling, privateSelection: Set(),
    currentRow: noRuling, closeRow: noRuling, verifiedSources: Set(), verifiedCount: -1, verifiedCity: "", officeVerdict: "unchecked" }

  action pinReview(review: str): bool = all {
    s.pinnedReview == "", verdicts.contains(review), s' = { ...s, pinnedReview: review }
  }
  action reconcile(policy: List[str], entries: Set[str], north: str, south: str): bool = s' =
    if (policy == order and entries == books and verdicts.contains(north) and
        north == south and north == s.pinnedReview)
      { ...s, proposed: officeRow(north), privateSelection: privateWinners(north) } else s

  // An authorized official can sign a ruling for the wrong handle or reason.
  // Canvass authenticates it even when office reconciliation would disagree.
  action appendRuling(row: Ruling, validSignature: bool): bool = s' =
    if (validSignature and rulings.contains(row) and s.closeRow == noRuling)
      { ...s, currentRow: row } else s
  action close = all {
    s.closeRow == noRuling, s.currentRow != noRuling, s' = { ...s, closeRow: s.currentRow }
  }
  // The independently signed count names a canvass close, its exact remote
  // contributions, turnout and city group. Cryptographic verification is abstract.
  action checkCount(anchor: Ruling, sources: Set[str], reported: int, city: str): bool = s' =
    if (s.closeRow != noRuling and anchor == s.closeRow and sources == publicWinners(anchor)
        and reported == sources.size() and city == cityGroup(sources))
      { ...s, verifiedSources: sources, verifiedCount: reported, verifiedCity: city } else s
  val released = s.officeVerdict == "released"
  action officeRelease = s' =
    if (s.verifiedCount < 0 or s.proposed == noRuling) s
    else if (s.closeRow == s.proposed and s.verifiedSources == s.privateSelection.intersect(latest))
      { ...s, officeVerdict: "released" } else { ...s, officeVerdict: "refused" }

  action step = {
    nondet review = verdicts.oneOf()
    nondet row = rulings.oneOf()
    nondet exact = Bool.oneOf()
    nondet sources = Set(latest, Set("east-1"), Set("west-2"), Set("west-1"), Set()).oneOf()
    nondet tally = Set(0, 1, 2).oneOf()
    nondet city = Set("empty", "no", "yes").oneOf()
    any {
      pinReview(review),
      reconcile(order, books, review, if (exact) review else ""),
      reconcile(order, books.exclude(Set("west-1")), review, review),
      reconcile(["remote", "provisional", "mail", "backup", "in-person"], books, review, review),
      appendRuling(row, exact), close, checkCount(row, sources, tally, city), officeRelease,
    }
  }

  invariant pinnedSelection = s.proposed != noRuling implies
    s.proposed == officeRow(s.pinnedReview) and s.privateSelection == privateWinners(s.pinnedReview)
  invariant frozenRuling = s.closeRow != noRuling implies s.closeRow == s.currentRow
  invariant exactPublicCount = s.verifiedCount >= 0 implies
    s.closeRow != noRuling and s.verifiedSources == publicWinners(s.closeRow) and
    s.verifiedCount == s.verifiedSources.size() and s.verifiedCity == cityGroup(s.verifiedSources) and
    not(s.verifiedSources.contains("west-1"))
  invariant releaseAgreesWithOffice = released implies
    s.proposed != noRuling and s.closeRow == s.proposed and s.verifiedCount >= 0 and
    s.verifiedSources == s.privateSelection.intersect(latest)
  observation provisionalWins = released and s.pinnedReview == "approve" and s.verifiedCount == 1
  observation remoteWins = released and s.pinnedReview == "reject" and s.verifiedCount == 2
  observation publiclyValidWrongTarget = s.proposed == barWest and s.closeRow == barEast and
    s.verifiedCount == 1 and s.officeVerdict == "refused"

  observation publiclyValidWrongReason = s.proposed == barWest and s.closeRow == ineligibleWest and
    s.verifiedSources == s.privateSelection.intersect(latest) and
    s.verifiedCount == 1 and s.verifiedCity == "empty" and s.officeVerdict == "refused"

  run approved = init.then(pinReview("approve")).then(reconcile(order, books, "approve", "approve"))
  run declined = init.then(pinReview("reject")).then(reconcile(order, books, "reject", "reject"))
  run westBarred = approved.then(appendRuling(barWest, true)).then(close)
  run provisionalWinsTest = westBarred.then(checkCount(barWest, Set("east-1"), 1, "empty"))
    .then(officeRelease).expect(provisionalWins and s.privateSelection == Set("east-1", "provisional"))
  run remoteWinsTest = declined.then(appendRuling(acceptWest, true)).then(close)
    .then(checkCount(acceptWest, latest, 2, "yes")).then(officeRelease).expect(remoteWins)
  run wrongAuthorityInputTest = init.then(pinReview("approve"))
    .then(reconcile(order, books, "approve", "")).expect(s.proposed == noRuling)
    .then(reconcile(order, books, "approve", "reject")).expect(s.proposed == noRuling)
    .then(reconcile(order, books, "reject", "reject")).expect(s.proposed == noRuling)
    .then(reconcile(order, books.exclude(Set("west-1")), "approve", "approve")).expect(s.proposed == noRuling)
    .then(reconcile(["remote", "provisional", "mail", "backup", "in-person"], books, "approve", "approve"))
    .expect(s.proposed == noRuling)
  run wrongHandleTest = approved.then(appendRuling(barEast, true)).then(close)
    .then(checkCount(barEast, Set("west-2"), 1, "yes")).then(officeRelease)
    .expect(publiclyValidWrongTarget and s.privateSelection.contains("east-1"))
  run wrongReasonTest = approved.then(appendRuling(ineligibleWest, true)).then(close)
    .then(checkCount(ineligibleWest, Set("east-1"), 1, "empty")).then(officeRelease)
    .expect(publiclyValidWrongReason)
  run changedContributionTest = westBarred.then(checkCount(barWest, latest, 2, "yes"))
    .expect(s.verifiedCount == -1).then(checkCount(barWest, Set("west-1"), 1, "empty"))
    .expect(s.verifiedCount == -1).then(checkCount(barWest, Set("east-1"), 2, "empty"))
    .then(officeRelease).expect(s.verifiedCount == -1 and not(released))
  run wrongCityTotalTest = declined.then(appendRuling(acceptWest, true)).then(close)
    .then(checkCount(acceptWest, latest, 2, "no")).then(officeRelease)
    .expect(s.verifiedCount == -1 and not(released))
  run excludedCityPartTest = westBarred.then(checkCount(barWest, Set("east-1"), 1, "yes"))
    .expect(s.verifiedCount == -1)
  run closeOrderTest = approved.then(appendRuling(barEast, false)).expect(s.currentRow == noRuling)
    .then(appendRuling(barEast, true)).then(appendRuling(barWest, true)).then(close)
    .then(appendRuling(barEast, true)).then(checkCount(barEast, Set("west-2"), 1, "yes"))
    .expect(s.closeRow == barWest and s.verifiedCount == -1)
    .then(checkCount(barWest, Set("east-1"), 1, "empty")).then(officeRelease).expect(provisionalWins)
}
