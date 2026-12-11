// One enrolled vault, one assignment and one revision. A and B are two
// independent openers with different valid, reviewed ballot bytes. Each
// name also denotes the exact signed retry packet for that choice.
module voterSigning {
  type State = {
    // Durable local state, then the independently recorded ballot.
    spent: bool, saved: str, receipt: str, recorded: str,
    // One extra recovery reader may keep a copy after the slot is cleared.
    jobs: str -> str, cached: str, flight: str,
    // Observations only. Counts saturate at two.
    grants: int, calls: int, early: bool, first: str,
  }
  pure val closed = Map("A" -> "", "B" -> "")
  pure def inc(n: int): int = if (n == 0) 1 else 2
  var s: State
  action init = s' = {
    spent: false, saved: "", receipt: "", recorded: "", jobs: closed, cached: "", flight: "",
    grants: 0, calls: 0, early: false, first: "",
  }

  // Open is only a snapshot. Recheck the unused slot atomically with
  // spending it, after message validation and before the key call.
  action start(p: str): bool = all {
    s.jobs.get(p) == "",
    s' = if (s.spent) s else { ...s, jobs: s.jobs.set(p, "open") },
  }
  action claim(p: str, valid: bool, weak: str): bool = all {
    s.jobs.get(p) == "open",
    // Validation can fail before the one-use callback runs. That leaves
    // even this handle free to submit a corrected message for validation.
    s' = if (not(valid)) s else if (not(s.spent) or weak == "split")
      { ...s, spent: weak != "late", jobs: s.jobs.set(p, "granted"), grants: inc(s.grants) }
      else { ...s, jobs: s.jobs.set(p, "") },
  }
  action sign(p: str): bool = all {
    s.jobs.get(p) == "granted",
    s' = { ...s, jobs: s.jobs.set(p, "signed"), calls: inc(s.calls),
      early: s.early or not(s.spent) },
  }
  action save(p: str, late: bool): bool = all {
    s.jobs.get(p) == "signed", s.saved == "", s.receipt == "", s.spent or late,
    s' = { ...s, saved: p, jobs: s.jobs.set(p, ""), spent: true,
      first: if (s.first == "") p else s.first },
  }

  // A stopped opener loses its grant or signature. The other handle may
  // still exist. Restart also models losing an in-flight request or reply.
  action stop(p: str): bool = s' = { ...s, jobs: s.jobs.set(p, "") }
  action restart = s' = { ...s, jobs: closed, cached: "", flight: "" }
  action restore = all {
    s.jobs == closed, s.saved == "", s.receipt == "", s.spent,
    s' = { ...s, spent: false },
  }

  // Recovery needs no open key. The same bytes may reach the recorder
  // again after the first response is lost. Exact evidence may also come
  // from checking the service history without another transmission.
  action cache = all {
    s.saved != "", s.cached == "", s' = { ...s, cached: s.saved },
  }
  action send(p: str, unsafe: bool): bool = all {
    s.flight == "",
    s' = if (s.saved == p or s.cached == p or (unsafe and s.jobs.get(p) == "signed"))
      { ...s, flight: p } else s,
  }
  action record = all {
    s.flight != "", s.recorded == "" or s.recorded == s.flight,
    s' = { ...s, recorded: s.flight },
  }
  action confirm(p: str): bool =
    s' = if (s.recorded == p and s.saved == p)
      { ...s, receipt: p, flight: "" } else s
  action clear = s' = if (s.receipt != "" and s.receipt == s.saved)
    { ...s, saved: "" } else s
  // After a peer cleared the slot, an exact reply and the same durable
  // receipt allow the cached reader to finish on a confirmed empty reread.
  action finishCached = all {
    s.cached != "", s.flight == s.cached, s.recorded == s.cached,
    s.receipt == s.cached, s.saved == "",
    s' = { ...s, cached: "", flight: "" },
  }

  action attempt(weak: str): bool = {
    nondet p = Set("A", "B").oneOf()
    any {
      start(p), claim(p, true, weak), claim(p, false, weak), sign(p), save(p, weak == "late"),
      stop(p), restart, cache, send(p, weak == "send"), record, confirm(p), clear, finishCached,
      all { weak == "restore", restore },
    }
  }
  action step = attempt("")
  action stepLate = attempt("late")
  action stepSplit = attempt("split")
  action stepRestore = attempt("restore")
  action stepSend = attempt("send")

  invariant oneGrant = s.grants <= 1
  invariant oneSignature = s.calls <= 1
  invariant spentFirst = not(s.early)
  invariant permanentSpend = s.grants > 0 implies s.spent
  invariant cachedCopy = s.cached != "" implies s.cached == s.first and
    (s.saved == s.cached or s.receipt == s.cached)
  invariant savedBeforeSend = (s.flight != "" implies s.flight == s.first) and
    (s.recorded != "" implies s.recorded == s.first)
  invariant exactRetry = s.saved != "" implies s.saved == s.first and s.calls > 0
  invariant receiptFirst = (s.receipt != "" implies s.receipt == s.recorded and s.receipt == s.first) and
    (s.first != "" and s.saved == "" implies s.receipt == s.first)

  observation unspentSignature = s.calls > 0 and not(s.spent)
  observation doubleUse = s.calls == 2
  observation lostPacket = s.recorded != "" and s.jobs == closed and s.first == ""

  run opened = init.then(start("A"))
  run claimed = opened.then(claim("A", true, ""))
  run signed = claimed.then(sign("A"))
  run saved = signed.then(save("A", false))
  run admitted = saved.then(send("A", false)).then(record)

  run rejectedMessageTest = opened.then(claim("A", false, "")).then(restart)
    .then(start("B")).then(claim("B", true, "")).then(sign("B"))
    .expect(s.grants == 1 and s.calls == 1 and s.jobs.get("B") == "signed")
  run correctedMessageTest = opened.then(claim("A", false, ""))
    .expect(s.jobs.get("A") == "open" and not(s.spent) and s.grants == 0)
    .then(claim("A", true, "")).then(sign("A")).expect(s.calls == 1 and s.grants == 1)
  run concurrentTest = opened.then(start("B")).then(claim("A", true, ""))
    .then(claim("B", true, "")).then(sign("A"))
    .expect(s.jobs.get("B") == "" and s.calls == 1 and s.grants == 1)
  run beforeSpendTest = opened.then(restart).then(start("B")).then(claim("B", true, ""))
    .expect(s.grants == 1 and s.spent)
  run beforeKeyTest = claimed.then(restart).then(start("B"))
    .expect(s.spent and s.jobs == closed and s.calls == 0 and s.saved == "")
  run beforeSaveTest = signed.then(send("A", false)).then(restart).then(start("B"))
    .expect(s.calls == 1 and s.saved == "" and s.jobs == closed and s.spent)
  run afterSaveTest = saved.then(restart).then(send("B", false)).expect(s.flight == "")
    .then(send("A", false)).expect(s.flight == "A" and s.calls == 1 and s.jobs == closed)
  run lostReplyTest = admitted.then(restart).then(confirm("B")).then(clear)
    .expect(s.saved == "A" and s.receipt == "")
    .then(send("A", false)).then(record).then(confirm("A")).then(restart)
    .expect(s.receipt == "A" and s.saved == "A")
    .then(clear).then(start("B")).expect(s.saved == "" and s.jobs == closed and s.spent and s.calls == 1)
  run checkOnlyTest = admitted.then(restart).then(confirm("A")).then(clear)
    .expect(s.receipt == "A" and s.saved == "" and s.spent)
  run cachedRetryTest = admitted.then(restart).then(cache).then(confirm("A")).then(clear)
    .expect(s.saved == "" and s.cached == "A" and s.receipt == "A")
    .then(send("B", false)).expect(s.flight == "")
    .then(send("A", false)).expect(s.flight == s.first and s.saved == "")
    .then(record).then(finishCached)
    .expect(s.cached == "" and s.receipt == "A" and s.calls == 1 and s.spent)
  run lateTest = opened.then(claim("A", true, "late")).then(sign("A")).then(restart)
    .then(start("B")).then(claim("B", true, "late")).then(sign("B")).expect(s.calls == 2)
  run splitTest = opened.then(start("B")).then(claim("A", true, "split"))
    .then(claim("B", true, "split")).then(sign("A")).then(sign("B")).expect(s.calls == 2)
  run restoredTest = signed.then(restart).then(restore).then(start("B"))
    .then(claim("B", true, "")).then(sign("B")).expect(s.calls == 2)
  run earlySendTest = signed.then(send("A", true)).then(record).then(restart)
    .expect(s.recorded == "A" and s.saved == "" and s.jobs == closed)
}
