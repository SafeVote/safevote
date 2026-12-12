// §8.2–8.4. This is the trial order, inventory and pair of reviewers in
// tests/private-canvass.ts. Each name stands for one authenticated tracker,
// handle or signed row. The public checker cannot read the private inventory.
module channelPrecedence {
  pure val order = ["provisional", "remote", "mail", "backup", "in-person"]
  pure val books = Set("west-1", "east-1", "west-2", "provisional")
  pure val latest = Set("east-1", "west-2") // West's signed reissue voided revision 1.
  pure val verdicts = Set("approve", "reject")
  pure val rulings = Set("bar-west", "accept-west", "bar-east")

  // No other private channel has a return in these books. Only two agreeing
  // reviews can settle the provisional return; approved provisional outranks remote.
  pure def privateWinners(review: str): Set[str] =
    if (review == "approve") Set("east-1", "provisional") else latest
  pure def officeRow(review: str): str =
    if (review == "approve") "bar-west" else "accept-west"
  // Last signed handle ruling before close, applied to the public remote ballots.
  pure def publicWinners(row: str): Set[str] =
    if (row == "bar-west") latest.exclude(Set("west-2"))
    else if (row == "bar-east") latest.exclude(Set("east-1")) else latest

  // East keeps its selected header, but the amendment voided its city
  // part. Only West revision 2 contributes a city group, [no=0,yes=1].
  pure def cityGroup(sources: Set[str]): str =
    if (sources.contains("west-2")) "yes" else "empty"

  type State = {
    pinnedReview: str, proposed: str, privateSelection: Set[str],
    currentRow: str, closeRow: str, verifiedSources: Set[str], verifiedCount: int,
    verifiedCity: str, released: bool,
  }
  var s: State
  action init = s' = { pinnedReview: "", proposed: "", privateSelection: Set(),
    currentRow: "", closeRow: "", verifiedSources: Set(), verifiedCount: -1, verifiedCity: "", released: false }

  action pinReview(review: str): bool = all {
    s.pinnedReview == "", verdicts.contains(review), s' = { ...s, pinnedReview: review }
  }
  action reconcile(policy: List[str], entries: Set[str], north: str, south: str): bool = s' =
    if (policy == order and entries == books and verdicts.contains(north) and
        north == south and north == s.pinnedReview)
      { ...s, proposed: officeRow(north), privateSelection: privateWinners(north) } else s

  // An authorized official can sign a ruling for the wrong enrolled handle.
  // Canvass authenticates it even when office reconciliation would disagree.
  action appendRuling(row: str, validSignature: bool): bool = s' =
    if (validSignature and rulings.contains(row) and s.closeRow == "")
      { ...s, currentRow: row } else s
  action close = all {
    s.closeRow == "", s.currentRow != "", s' = { ...s, closeRow: s.currentRow }
  }
  // The independently signed count names a canvass close, its exact remote
  // contributions, turnout and city group. Cryptographic verification is abstract.
  action checkCount(anchor: str, sources: Set[str], reported: int, city: str): bool = s' =
    if (s.closeRow != "" and anchor == s.closeRow and sources == publicWinners(anchor)
        and reported == sources.size() and city == cityGroup(sources))
      { ...s, verifiedSources: sources, verifiedCount: reported, verifiedCity: city } else s
  action officeRelease = s' =
    if (s.verifiedCount >= 0 and s.closeRow == s.proposed and
        s.verifiedSources == s.privateSelection.intersect(latest))
      { ...s, released: true } else s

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

  invariant pinnedSelection = s.proposed != "" implies
    s.proposed == officeRow(s.pinnedReview) and s.privateSelection == privateWinners(s.pinnedReview)
  invariant frozenRuling = s.closeRow != "" implies s.closeRow == s.currentRow
  invariant exactPublicCount = s.verifiedCount >= 0 implies
    s.closeRow != "" and s.verifiedSources == publicWinners(s.closeRow) and
    s.verifiedCount == s.verifiedSources.size() and s.verifiedCity == cityGroup(s.verifiedSources) and
    not(s.verifiedSources.contains("west-1"))
  invariant releaseAgreesWithOffice = s.released implies
    s.proposed != "" and s.closeRow == s.proposed and s.verifiedCount >= 0 and
    s.verifiedSources == s.privateSelection.intersect(latest)
  observation provisionalWins = s.released and s.pinnedReview == "approve" and s.verifiedCount == 1
  observation remoteWins = s.released and s.pinnedReview == "reject" and s.verifiedCount == 2
  observation publiclyValidWrongTarget = s.proposed == "bar-west" and s.closeRow == "bar-east" and
    s.verifiedCount == 1 and not(s.released)

  run approved = init.then(pinReview("approve")).then(reconcile(order, books, "approve", "approve"))
  run declined = init.then(pinReview("reject")).then(reconcile(order, books, "reject", "reject"))
  run westBarred = approved.then(appendRuling("bar-west", true)).then(close)
  run provisionalWinsTest = westBarred.then(checkCount("bar-west", Set("east-1"), 1, "empty"))
    .then(officeRelease).expect(provisionalWins and s.privateSelection == Set("east-1", "provisional"))
  run remoteWinsTest = declined.then(appendRuling("accept-west", true)).then(close)
    .then(checkCount("accept-west", latest, 2, "yes")).then(officeRelease).expect(remoteWins)
  run wrongAuthorityInputTest = init.then(pinReview("approve"))
    .then(reconcile(order, books, "approve", "")).expect(s.proposed == "")
    .then(reconcile(order, books, "approve", "reject")).expect(s.proposed == "")
    .then(reconcile(order, books, "reject", "reject")).expect(s.proposed == "")
    .then(reconcile(order, books.exclude(Set("west-1")), "approve", "approve")).expect(s.proposed == "")
    .then(reconcile(["remote", "provisional", "mail", "backup", "in-person"], books, "approve", "approve"))
    .expect(s.proposed == "")
  run wrongHandleTest = approved.then(appendRuling("bar-east", true)).then(close)
    .then(checkCount("bar-east", Set("west-2"), 1, "yes")).then(officeRelease)
    .expect(publiclyValidWrongTarget and s.privateSelection.contains("east-1"))
  run changedContributionTest = westBarred.then(checkCount("bar-west", latest, 2, "yes"))
    .expect(s.verifiedCount == -1).then(checkCount("bar-west", Set("west-1"), 1, "empty"))
    .expect(s.verifiedCount == -1).then(checkCount("bar-west", Set("east-1"), 2, "empty"))
    .then(officeRelease).expect(s.verifiedCount == -1 and not(s.released))
  run wrongCityTotalTest = declined.then(appendRuling("accept-west", true)).then(close)
    .then(checkCount("accept-west", latest, 2, "no")).then(officeRelease)
    .expect(s.verifiedCount == -1 and not(s.released))
  run excludedCityPartTest = westBarred.then(checkCount("bar-west", Set("east-1"), 1, "yes"))
    .expect(s.verifiedCount == -1)
  run closeOrderTest = approved.then(appendRuling("bar-east", false)).expect(s.currentRow == "")
    .then(appendRuling("bar-east", true)).then(appendRuling("bar-west", true)).then(close)
    .then(appendRuling("bar-east", true)).then(checkCount("bar-east", Set("west-2"), 1, "yes"))
    .expect(s.closeRow == "bar-west" and s.verifiedCount == -1)
    .then(checkCount("bar-west", Set("east-1"), 1, "empty")).then(officeRelease).expect(provisionalWins)
}
