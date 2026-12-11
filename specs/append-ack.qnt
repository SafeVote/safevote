// A single guarded append whose primary commit loses its acknowledgment.
// O and A are exact witnessed histories one position apart. Both the primary
// and the independent journal start with reservation A. An altered slot B
// keeps the same genuine signed history but changes the stored credential.
// Fixed pins, opening, journal identity, writer, open poll and matching clocks.
// Only the explicit recovery path is modeled after commit. Ordinary recording,
// key custody, promotion, disk rollback and progress are outside this bound.
module appendAck {
  type State = {
    primary: str, slot: str, kept: str, acknowledged: bool, fenced: bool,
    checked: bool, ready: bool, event: str, reply: str, calls: int,
  }
  var s: State
  action init = s' = {
    primary: "O", slot: "A", kept: "O", acknowledged: false, fenced: false,
    checked: false, ready: false, event: "reserved", reply: "", calls: 0,
  }
  pure def mark(x: State, e: str): State = { ...x, event: e, reply: "" }
  val refused = { ...mark(s, "refused"), checked: false }
  action commit = all {
    s.primary == "O",
    s' = { ...mark(s, "commit"), primary: "A", calls: s.calls + 1 },
  }
  action restart = s' = { ...mark(s, "restart"), checked: false, ready: false }
  action damage = all {
    s.primary == "A", s.kept == "O", not(s.checked), not(s.acknowledged),
    s' = { ...mark(s, "damage"), slot: "B" },
  }
  action fence = all {
    s.primary == "A", not(s.acknowledged), not(s.fenced),
    s' = { ...mark(s, "fence"), fenced: true },
  }

  // Recovery verifies the exact signed step from O, including the completed
  // slot. It can find the independent prefix still at O or already at A.
  action recover(headOnly: bool): bool = all {
    s.primary == "A", not(s.ready), not(s.checked),
    s' = if (s.fenced or (not(headOnly) and s.slot != "A")) refused
      else if (s.acknowledged)
        (if (s.kept == "A") mark(s, "replay") else refused)
      else { ...mark(s, "checked"), checked: true },
  }
  action retain = all {
    s.checked, s.kept == "O",
    s' = if (s.fenced) refused else { ...mark(s, "retain"), kept: "A" },
  }
  // A writer fence between validation and the journal compare-and-swap
  // invalidates the prepared acknowledgment, even after successful retention.
  action acknowledge(weak: str): bool = all {
    s.checked,
    s' = if ((s.kept == "A" or weak == "early") and (not(s.fenced) or weak == "stale"))
      { ...mark(s, "ack"), acknowledged: true, checked: false } else refused,
  }
  action startup = all {
    s.primary == "A", not(s.checked),
    s' = if (s.acknowledged and not(s.fenced))
      { ...mark(s, "open"), ready: true } else refused,
  }
  action retry = all {
    s.primary == "A", not(s.checked),
    s' = if (s.ready and s.kept == "A" and s.slot == "A")
      { ...mark(s, "reply"), reply: "A" } else refused,
  }
  action attempt(weak: str): bool = any {
    commit, restart, damage, fence, recover(weak == "head"), retain,
    acknowledge(weak), startup, retry,
  }
  action step = attempt("")
  action stepHeadOnly = attempt("head")
  action stepEarly = attempt("early")
  action stepStale = attempt("stale")

  invariant exactRequest = (s.checked or s.acknowledged) implies s.slot == "A"
  invariant retainedFirst = s.acknowledged implies s.kept == "A"
  invariant currentAuthority = s.event == "ack" implies not(s.fenced)
  invariant gatedRelease = (s.ready implies s.acknowledged and not(s.fenced)) and
    (s.reply != "" implies s.ready and s.reply == s.kept and s.reply == s.primary)
  invariant noResigning = s.calls == (if (s.primary == "O") 0 else 1)
  observation alteredSlot = s.acknowledged and s.slot == "B"
  observation missingRetention = s.acknowledged and s.kept == "O"
  observation fencedAck = s.event == "ack" and s.fenced

  run gap = init.then(commit)
  run interruptedTest = gap.then(retry).then(restart).then(startup)
    .expect(s.event == "refused" and s.reply == "")
    .then(recover(false)).then(retain).then(restart).then(startup)
    .expect(s.event == "refused" and not(s.acknowledged))
    .then(recover(false)).then(acknowledge("")).then(restart)
    .then(recover(false)).expect(s.event == "replay" and s.reply == "")
    .then(startup).then(retry).expect(s.reply == "A" and s.calls == 1)
  run mismatchedTest = gap.then(restart).then(damage).then(recover(false))
    .expect(s.event == "refused" and s.kept == "O" and not(s.acknowledged))
  run headOnlyTest = gap.then(damage).then(recover(true)).then(retain)
    .then(acknowledge("")).expect(alteredSlot)
  run earlyTest = gap.then(recover(false)).then(acknowledge("early")).expect(missingRetention)
  run staleTest = gap.then(recover(false)).then(retain).then(fence)
    .then(acknowledge("stale")).expect(fencedAck)
}
