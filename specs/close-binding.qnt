// -*- mode: Bluespec; -*-

/// One election after acknowledged freeze. A and B are distinct close
/// ledger identities with otherwise identical reservation authority,
/// election pins, head and frozen-history digest. The writer is fixed.
/// An independent authority serializes intent and acknowledgement and
/// survives rollback of the primary. No promotion or close signatures.
module closeBinding {
  pure val ledgers = Set("A", "B")
  type State = {
    intent: str, primary: str, ack: bool, status: str,
    transaction: str, observed: str, event: str, used: str,
    // Observations only. Never used in a transition guard.
    first: str, lost: bool,
  }
  var s: State
  action init = s' = {
    intent: "", primary: "", ack: false, status: "active",
    transaction: "", observed: "", event: "init", used: "",
    first: "", lost: false,
  }
  val idle = s.transaction == ""
  val live = s.status == "active"
  val quiet = { ...s, used: "" }
  val refused = { ...quiet, event: "refused" }

  // Save independent intent under the election lock before binding an
  // empty primary. Only the identical, still unacknowledged intent can retry.
  action begin(id: str, rebind: bool): bool = all {
    idle,
    s' = if (live and s.primary == "" and (not(s.ack) or rebind) and
             (s.intent == "" or s.intent == id))
      { ...quiet, intent: id, transaction: id, observed: "", event: "intent",
        first: if (s.first == "") id else s.first }
      else refused,
  }
  action commit = all {
    not(idle),
    s' = if (live and s.transaction == s.intent and s.primary == "")
      { ...quiet, primary: s.transaction, transaction: "", event: "commit" }
      else { ...refused, transaction: "" },
  }

  // The caller may hold an earlier read across a restore. Check the
  // committed row again under lock at acknowledgement. A cached observation
  // alone cannot certify the current primary.
  action inspect(id: str): bool = all {
    idle,
    s' = if (live and id == s.intent and id == s.primary)
      { ...quiet, observed: id, event: "read" } else refused,
  }
  action acknowledge(id: str, cached: bool): bool = all {
    idle,
    s' = if (live and not(s.ack) and id == s.intent and s.observed == id and
             (cached or s.primary == id))
      { ...quiet, ack: true, event: "ack" } else refused,
  }

  // Gate every use, including after a lost acknowledgement reply. The
  // next model checks individual journal requests and signed responses.
  action use(id: str, anyLedger: bool, unfenced: bool): bool = all {
    idle,
    s' = if ((live or (unfenced and s.status == "fenced")) and s.ack and
             s.intent == s.primary and (anyLedger or id == s.intent))
      { ...quiet, used: id, event: "close" } else refused,
  }
  action restart =
    s' = { ...quiet, observed: "", transaction: "", event: "restart" }
  action rollback = all {
    idle, s.primary != "",
    s' = { ...quiet, primary: "", lost: s.lost or s.ack, event: "rollback" },
  }
  action status(mode: str): bool = all {
    s.status != "fenced",
    s' = { ...quiet, status: mode, event: "status" },
  }
  action attempt(weak: str): bool = any {
    commit, restart, rollback, status("offline"), status("active"), status("fenced"),
    { nondet id = ledgers.oneOf()
      any { begin(id,weak == "rebind"), inspect(id), acknowledge(id,weak == "cached"),
        use(id,weak == "substitute",weak == "unfenced") } },
  }
  action step = attempt("")
  action stepRebind = attempt("rebind")
  action stepCached = attempt("cached")
  action stepSubstitute = attempt("substitute")
  action stepUnfenced = attempt("unfenced")

  invariant immutableChoice = s.intent == s.first and
    (s.primary == "" or s.primary == s.first) and (s.ack implies s.first != "")
  invariant intentBeforeCommit = s.event == "commit" implies s.primary != "" and s.primary == s.intent
  invariant freshAcknowledgment = s.event == "ack" implies
    s.observed == s.primary and s.primary == s.intent and s.primary != ""
  invariant rollbackStops = s.lost implies s.primary == "" and s.used == ""
  invariant exactLedger = s.used != "" implies s.ack and s.used == s.intent and s.used == s.primary
  invariant currentWriter = Set("intent","commit","read","ack","close").contains(s.event) implies live
  observation rebound = s.lost and s.event == "close"
  observation staleAcknowledgment = s.event == "ack" and s.primary == ""
  observation wrongLedger = s.used != "" and s.used != s.first
  observation fencedUse = s.status == "fenced" and s.event == "close"

  run written = init.then(begin("A",false)).then(commit)
  run readBack = written.then(inspect("A"))
  run bound = readBack.then(acknowledge("A",false))
  run interruptedTest = init.then(begin("A",false)).then(restart)
    .then(begin("B",false)).expect(s.event == "refused" and s.intent == "A")
    .then(begin("A",false)).then(commit).then(restart)
    .then(acknowledge("A",false)).expect(s.event == "refused")
    .then(inspect("A")).then(acknowledge("A",false)).then(restart)
    .then(use("A",false,false)).expect(s.used == "A")
  run readRetryTest = readBack.then(rollback).then(acknowledge("A",false))
    .expect(s.event == "refused" and not(s.ack)).then(begin("A",false)).then(commit)
    .then(inspect("A")).then(acknowledge("A",false)).then(use("A",false,false))
    .expect(s.used == "A")
  run competingTest = written.then(inspect("B")).expect(s.event == "refused")
    .then(inspect("A")).then(acknowledge("B",false)).expect(not(s.ack))
    .then(use("A",false,false)).expect(s.event == "refused")
    .then(acknowledge("A",false)).then(use("B",false,false)).expect(s.event == "refused")
  run rollbackTest = bound.then(rollback).then(restart)
    .then(begin("A",false)).expect(s.event == "refused")
    .then(begin("B",false)).then(use("A",false,false))
    .expect(s.event == "refused" and s.primary == "" and s.ack)
  run fenceTest = readBack.then(status("fenced")).then(acknowledge("A",false))
    .expect(s.event == "refused" and not(s.ack))
  run outageTest = bound.then(status("offline")).then(use("A",false,false))
    .expect(s.event == "refused").then(status("active")).then(use("A",false,false))
    .expect(s.used == "A").then(status("fenced")).then(use("A",false,false))
    .expect(s.event == "refused")
  run rebindTest = bound.then(rollback).then(begin("A",true)).then(commit)
    .then(use("A",false,false)).expect(rebound)
  run cachedTest = readBack.then(rollback).then(acknowledge("A",true)).expect(staleAcknowledgment)
  run substituteTest = bound.then(use("B",true,false)).expect(wrongLedger)
  run unfencedTest = bound.then(status("fenced")).then(use("A",false,true)).expect(fencedUse)
}
