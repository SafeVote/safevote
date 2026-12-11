// -*- mode: Bluespec; -*-

/// One guarded election. H is the verified opening and A/B are two rival
/// one-entry extensions. The journal and retained store survive a primary
/// restore. A fence stops the only writer. Clock accuracy, signer custody,
/// promotion, cryptography, atomicity of external calls and progress are
/// outside this bound. "sign" is a request to the close signer.
module guardedFreeze {
  type State = {
    head: str, kept: str, pending: str, slot: str,
    clock: str, writingClock: bool, down: str, fenced: bool,
    intent: str, locked: bool, primary: bool, retained: bool, ack: bool,
    event: str,
  }
  var s: State
  pure val heads = Set("H", "A", "B")
  action start(clock: str): bool = s' = {
    head: "H", kept: "H", pending: "", slot: "", clock: clock,
    writingClock: false, down: "", fenced: false, intent: "", locked: false,
    primary: false, retained: false, ack: false, event: "start",
  }
  action init = any { start("manual"), start("open") }
  val refused = { ...s, event: "refused" }
  val live = not(s.fenced) and s.down == ""
  val idle = not(s.locked) and not(s.writingClock)
  val clear = s.pending == "" and s.slot == ""
  val matched = s.head == s.kept and s.head == s.intent
  val closed = s.clock == "manual" or s.clock == "closed"
  val sealed = matched and clear and closed and s.primary and s.retained

  // The cutoff is a separate transaction. The retained clock advances
  // first. A restart loses the transaction, leaving an unmatched floor.
  action cutoff = all {
    idle, s.clock == "open",
    s' = if (live) { ...s, clock: "gap", writingClock: true, event: "cutoff" } else refused,
  }
  action commitClock = all {
    s.writingClock,
    s' = { ...s, clock: "closed", writingClock: false, event: "clock" },
  }

  // A successful reservation stands for both pending copies. A same-head
  // restore can erase only the primary slot. Drain includes verified append
  // and custody acknowledgement. The retained log may still be one behind.
  action reserve(p: str, ignoreIntent: bool): bool = all {
    idle,
    s' = if (live and clear and s.head == "H" and not(s.primary) and not(s.retained) and
             (s.clock == "manual" or s.clock == "open") and
             (ignoreIntent or s.intent == ""))
      { ...s, pending: p, slot: p, event: "reserve" } else refused,
  }
  action drain = all {
    idle, s.pending != "",
    s' = if (live and s.slot == s.pending and s.intent == "" and s.clock != "gap")
      { ...s, head: s.slot, slot: "", pending: "", event: "drain" } else refused,
  }
  action sync = all {
    idle, s.kept != s.head,
    s' = if (live and s.clock != "gap") { ...s, kept: s.head, event: "sync" } else refused,
  }

  // Under the election lock, compare the exact target, both pending
  // copies, clocks and authority, then save intent independently. Only an
  // exact retry may resume it. A retained marker forbids refreezing a restore.
  action begin(h: str, ignoreGap: bool): bool = all {
    idle,
    s' = if (live and clear and (closed or (ignoreGap and s.clock == "gap")) and
             h == s.head and h == s.kept and (s.intent == "" or s.intent == h) and
             not(s.primary) and not(s.retained))
      { ...s, intent: h, locked: true, event: "intent" } else refused,
  }
  action commit = all {
    s.locked,
    s' = if (live and clear and matched and closed)
      { ...s, primary: true, locked: false, event: "commit" }
      else { ...refused, locked: false },
  }
  action retain(h: str): bool = all {
    idle,
    s' = if (live and s.primary and h == s.head and matched and clear and closed)
      { ...s, retained: true, event: "retain" } else refused,
  }
  // The reply can be lost after this write. Repeating the comparison is
  // harmless, but the signer must independently recheck the current writer.
  action acknowledge(h: str): bool = all {
    idle,
    s' = if (live and sealed and h == s.head)
      { ...s, ack: true, event: "ack" } else refused,
  }
  action sign(h: str, early: bool, unfenced: bool): bool = all {
    idle,
    s' = if (s.down == "" and (not(s.fenced) or unfenced) and sealed and
             h == s.head and (s.ack or early))
      { ...s, event: "sign" } else refused,
  }
  // Restore only the frozen dashboard. No signing or state repair.
  action recover = all {
    idle,
    s' = if (live and sealed and s.ack) { ...s, event: "recover" } else refused,
  }
  action restart = s' = { ...s, locked: false, writingClock: false, event: "restart" }
  action restore = all {
    idle, s.primary or s.slot != "",
    s' = { ...s, primary: false, slot: "", event: "restore" },
  }
  action outage(store: str): bool = s' = { ...s, down: store, event: "availability" }
  action fence = all {
    idle, s.down != "journal",
    s' = { ...s, fenced: true, event: "fence" },
  }

  action attempt(weak: str): bool = any {
    cutoff, commitClock, drain, sync, commit, restart, restore, fence, recover,
    outage(""), outage("journal"), outage("prefix"),
    { nondet p = Set("A","B").oneOf()
      reserve(p, weak == "ignoreIntent") },
    { nondet h = heads.oneOf()
      any { begin(h,weak == "ignoreGap"), retain(h), acknowledge(h),
        sign(h,weak == "early",weak == "unfenced") } },
  }
  action step = attempt("")
  action stepIgnoreIntent = attempt("ignoreIntent")
  action stepIgnoreGap = attempt("ignoreGap")
  action stepEarly = attempt("early")
  action stepUnfenced = attempt("unfenced")

  invariant drainedIntent = s.intent != "" implies clear and matched
  invariant windowBeforeIntent = s.intent != "" implies closed
  invariant primaryAfterIntent = s.primary implies matched and clear and closed
  invariant markerBound = (s.retained implies matched and clear and closed) and
    (s.event == "retain" implies s.primary)
  invariant ackAfterRetention = (s.ack implies s.retained) and (s.event == "ack" implies sealed)
  invariant currentWriter = Set("intent","commit","retain","ack","sign","reserve","drain","sync").contains(s.event)
    implies live
  invariant frozenRecovery = s.event == "recover" implies live and sealed and s.ack
  invariant guardedClose = s.event == "sign" implies sealed and s.ack
  invariant rollbackStops = (s.retained and not(s.primary)) implies
    not(Set("intent","reserve","ack","sign").contains(s.event))
  observation rivalReservation = s.event == "reserve" and s.intent != ""
  observation brokenClock = s.event == "intent" and s.clock == "gap"
  observation prematureClose = s.event == "sign" and not(s.ack)
  observation retiredClose = s.event == "sign" and s.fenced

  run intentRetryTest = start("manual").then(begin("H",false)).then(restart)
    .then(reserve("A",false)).expect(s.event == "refused" and s.intent == "H")
    .then(begin("B",false)).expect(s.event == "refused")
    .then(begin("H",false)).then(commit).then(restart).then(retain("H")).then(restart)
    .then(sign("H",false,false)).expect(s.event == "refused")
    .then(acknowledge("H")).then(restart).then(acknowledge("H")).then(sign("H",false,false))
    .expect(s.event == "sign" and sealed and s.ack)
  run drainTest = start("open").then(reserve("A",false)).then(reserve("B",false))
    .expect(s.slot == "A" and s.event == "refused").then(cutoff).then(commitClock)
    .then(begin("H",false)).expect(s.event == "refused" and s.intent == "")
    .then(drain).then(begin("A",false)).expect(s.event == "refused" and s.kept == "H")
    .then(sync).then(begin("H",false)).expect(s.event == "refused")
    .then(begin("A",false)).then(commit).then(retain("B")).expect(not(s.retained))
    .then(retain("A")).then(acknowledge("B")).expect(not(s.ack))
    .then(acknowledge("A")).then(sign("H",false,false)).expect(s.event == "refused")
    .then(sign("A",false,false)).expect(s.event == "sign")
  run frozenRecoveryTest = start("manual").then(begin("H",false)).then(commit)
    .then(retain("H")).then(restart).then(recover).expect(s.event == "refused")
    .then(acknowledge("H")).then(restart).then(recover).expect(s.event == "recover" and sealed)
    .then(reserve("A",false)).expect(s.event == "refused" and clear)
    .then(restore).then(recover).expect(s.event == "refused")
  run lostSlotTest = start("manual").then(reserve("A",false)).then(restore)
    .then(begin("H",false)).expect(s.event == "refused" and s.pending == "A" and s.slot == "")
  run clockGapTest = start("open").then(begin("H",false)).expect(s.event == "refused")
    .then(cutoff).then(restart).then(begin("H",false))
    .expect(s.event == "refused" and s.intent == "" and s.clock == "gap")
  run outageTest = start("manual").then(outage("journal")).then(begin("H",false))
    .expect(s.intent == "").then(outage("")).then(begin("H",false)).then(commit)
    .then(outage("prefix")).then(retain("H")).then(acknowledge("H")).expect(not(s.ack))
    .then(outage("")).then(retain("H")).then(outage("journal")).then(acknowledge("H"))
    .expect(not(s.ack)).then(outage("")).then(acknowledge("H"))
    .then(outage("journal")).then(sign("H",false,false)).expect(s.event == "refused")
    .then(outage("")).then(sign("H",false,false)).expect(s.event == "sign")
  run markerRollbackTest = start("manual").then(begin("H",false)).then(commit).then(retain("H"))
    .then(restore).then(begin("H",false)).expect(s.event == "refused")
    .then(acknowledge("H")).expect(s.event == "refused" and not(s.ack))
  run acknowledgedRollbackTest = start("manual").then(begin("H",false)).then(commit)
    .then(retain("H")).then(acknowledge("H")).then(restore)
    .then(sign("H",false,false)).expect(s.event == "refused" and s.ack)
  run fenceTest = start("manual").then(begin("H",false)).then(commit)
    .then(retain("H")).then(acknowledge("H")).then(fence).then(sign("H",false,false))
    .expect(s.event == "refused" and s.ack)
  run ignoreIntentTest = start("manual").then(begin("H",false)).then(restart)
    .then(reserve("B",true)).expect(rivalReservation)
  run ignoreGapTest = start("open").then(cutoff).then(restart).then(begin("H",true))
    .expect(brokenClock)
  run earlyTest = start("manual").then(begin("H",false)).then(commit).then(retain("H"))
    .then(sign("H",true,false)).expect(prematureClose)
  run unfencedTest = start("manual").then(begin("H",false)).then(commit)
    .then(retain("H")).then(acknowledge("H")).then(fence).then(sign("H",false,true))
    .expect(retiredClose)
}
