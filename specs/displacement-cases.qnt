// Policy comparison only. One election, handle and active writer. Both
// reviews concern verified displacement, with valid consent, signatures,
// clock and open intake. A linear head identifies the reviewed history and
// active key. The exact packet includes the signed change and credential.
// The review can race. Spending and reservation serialize across case IDs.
module displacementCases {
  type Case = { head: int, revision: int, packet: str, status: str }
  pure val empty = { head: 0, revision: 0, packet: "", status: "" }
  type State = { a: Case, b: Case, head: int, revision: int, event: str, caller: str }
  var s: State
  action init = s' = { a: empty, b: empty, head: 0, revision: 1, event: "init", caller: "" }

  pure def spent(c: Case): bool = c.status != "" and c.status != "approved"
  pure def busy(c: Case): bool = spent(c) and c.status != "acknowledged"
  pure def samePacket(c: Case, d: Case): bool =
    c.head == d.head and c.revision == d.revision and c.packet == d.packet
  def own(id: str): Case = if (id == "A") s.a else s.b
  def other(id: str): Case = if (id == "A") s.b else s.a
  val clear = not(busy(s.a) or busy(s.b))
  def record(id: str, event: str): State = { ...s, caller: id, event: event }
  def recordCase(id: str, c: Case, event: str): State = {
    val updated = record(id,event)
    if (id == "A") { ...updated, a: c } else { ...updated, b: c }
  }

  // Each ID has one immutable approval. A second review may bind a new
  // amendment at a later head while the disputed ballot revision is unchanged.
  action review(id: str, packet: str): bool = all {
    clear, own(id) == empty,
    s' = recordCase(id,{ head: s.head, revision: s.revision, packet: packet,
                 status: "approved" },"review"),
  }
  action reserve(id: str, perCaseOnly: bool): bool = {
    val c = own(id)
    val rival = other(id)
    val unused = not(spent(rival)) or rival.revision != c.revision
    s' = if (clear and c.status == "approved" and c.head == s.head and
             c.revision == s.revision and (unused or perCaseOnly))
      recordCase(id,{ ...c, status: "claimed" },"reserve")
      else record(id,"refused")
  }

  // The independent reservation and the spend commit together, before
  // the primary slot. Losing the primary write leaves a blocking gap.
  action install(id: str): bool = all {
    own(id).status == "claimed",
    s' = recordCase(id,{ ...own(id), status: "pending" },"install"),
  }
  action restart = {
    pure def stopped(c: Case): Case =
      if (c.status == "claimed") { ...c, status: "gap" } else c
    s' = { ...s, a: stopped(s.a), b: stopped(s.b), event: "restart", caller: "" }
  }
  // Verified primary commit changes the head and key, never the ballot
  // revision. Acknowledgment includes rechecking the exact retained result.
  action commit(id: str): bool = all {
    own(id).status == "pending",
    val updated = recordCase(id,{ ...own(id), status: "committed" },"commit")
    s' = { ...updated, head: s.head + 1 },
  }
  action acknowledge(id: str): bool = all {
    own(id).status == "committed",
    s' = recordCase(id,{ ...own(id), status: "acknowledged" },"acknowledge"),
  }
  action lookup(id: str, bytesOnly: bool): bool = {
    val alias = other(id).status == "acknowledged" and samePacket(own(id),other(id))
    s' = if (own(id).status == "acknowledged" or (bytesOnly and alias))
      record(id,"return") else record(id,"refused")
  }
  // An independently verified *later* disputed ballot, after ordinary
  // intake. Reissue alone cannot manufacture this event.
  action laterDispute = all {
    clear, s.revision == 1,
    s.a.status == "acknowledged" or s.b.status == "acknowledged",
    s' = { ...s, revision: 2, head: s.head + 1, event: "later", caller: "" },
  }
  action attempt(weak: str): bool = any {
    restart, laterDispute,
    { nondet id = Set("A","B").oneOf()
      any { review(id,"X"), review(id,"Y"), reserve(id,weak == "case"),
            install(id), commit(id), acknowledge(id), lookup(id,weak == "bytes") } },
  }
  action step = attempt("")
  action stepCaseOnly = attempt("case")
  action stepBytesOnly = attempt("bytes")

  invariant onePerRevision = not(spent(s.a) and spent(s.b) and s.a.revision == s.b.revision)
  invariant onePending = not(busy(s.a) and busy(s.b))
  invariant approvedHead = s.event == "reserve" implies
    own(s.caller).head == s.head and own(s.caller).revision == s.revision
  invariant exactLookup = s.event == "return" implies own(s.caller).status == "acknowledged"
  observation freshDuplicate = s.event == "reserve" and spent(other(s.caller)) and
    other(s.caller).revision == s.revision and other(s.caller).head < s.head
  observation aliasRelease = s.event == "return" and own(s.caller).status == "approved"

  run first = init.then(review("A","X"))
  run race = first.then(review("B","Y"))
  run claimed = first.then(reserve("A",false))
  run complete = claimed.then(install("A")).then(commit("A")).then(acknowledge("A"))
  run aliasReady = first.then(review("B","X")).then(reserve("A",false))
    .then(install("A")).then(commit("A")).then(acknowledge("A")).then(restart)
  run reviewedAgain = complete.then(restart).then(review("B","Y"))

  run competingTest = race.then(reserve("B",false)).then(reserve("A",false))
    .expect(s.event == "refused" and s.b.status == "claimed" and not(spent(s.a)))
    .then(install("B")).then(restart).then(reserve("A",false)).expect(s.event == "refused")
    .then(commit("B")).then(acknowledge("B")).then(reserve("A",false))
    .expect(s.event == "refused" and s.a.head < s.head)
  run missingPrimaryTest = race.then(reserve("A",false)).then(restart)
    .then(reserve("B",false)).expect(s.event == "refused" and s.a.status == "gap")
    .then(reserve("A",false)).expect(s.event == "refused" and s.head == 0)
  run beforeAckTest = race.then(reserve("A",false)).then(install("A")).then(commit("A"))
    .then(restart).then(lookup("A",false)).expect(s.event == "refused")
    .then(reserve("B",false)).expect(s.event == "refused")
    .then(acknowledge("A")).then(lookup("A",false)).expect(s.event == "return")
  run sameBytesTest = aliasReady.then(lookup("B",false)).expect(s.event == "refused")
    .then(lookup("A",false)).expect(s.event == "return")
  // Losing the replacement key is invisible to the journal. A lookup
  // after restart cannot reopen A or advance the ballot revision for B.
  run sameRevisionTest = reviewedAgain.then(lookup("A",false))
    .expect(s.event == "return" and s.a.status == "acknowledged")
    .then(reserve("A",false)).expect(s.event == "refused")
    .then(reserve("B",false))
    .expect(s.event == "refused" and s.b.head == s.head and s.revision == 1)
  run nextRevisionTest = complete.then(laterDispute).then(review("B","Y"))
    .then(reserve("B",false)).expect(s.event == "reserve" and s.b.revision == 2)
    .then(install("B")).then(commit("B")).then(acknowledge("B"))
    .expect(s.a.status == "acknowledged" and s.b.status == "acknowledged")
  run weakCaseTest = reviewedAgain.then(reserve("B",true)).expect(freshDuplicate)
  run weakBytesTest = aliasReady.then(lookup("B",true)).expect(aliasRelease)
}
