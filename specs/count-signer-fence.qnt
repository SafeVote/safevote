// Design model for one test count key, one slot at index 1, and two writers.
// All state types are finite. Pins, key, ledger IDs, head and count request are
// fixed. Exact means the authenticated caller supplies those bindings, the
// authorized statement and its predecessor. No key or cryptography is modeled.
module countSignerFence {
  type Writer = Original | Successor
  type Gate = Active | Draining | Fenced
  type Prefix = Short | Complete     // both are at close-ledger serial 16
  type Slot = Vacant | InFlight | SavedA | SavedB
  type Result = NoResult | SigA | SigB
  type Process = Serving | Stopped | Offline
  type Work = Idle | Granted | ProducedA | ProducedB
  type Calls = Never | Once | Twice
  type Reply = { caller: Writer, signature: Result }
  type Event = Quiet | Refused | Began(Writer) | Replied(Reply)
  type Durable = { writer: Writer, gate: Gate, prefix: Prefix, slot: Slot }
  type State = { local: Durable, checkpoint: Durable, process: Process,
    work: Work, calls: Calls, first: Result, event: Event }
  var s: State

  pure val opening: Durable = { writer: Original, gate: Active, prefix: Short, slot: Vacant }
  action init = s' = { local: opening, checkpoint: opening, process: Serving,
    work: Idle, calls: Never, first: NoResult, event: Quiet }
  val current = s.process == Serving and s.local == s.checkpoint
  // A completed mutation is represented together with its independently
  // durable commitment. The outside authority never equivocates or rolls back.
  pure def commit(x: State, d: Durable): State =
    { ...x, local: d, checkpoint: d, event: Quiet }
  pure def outcome(slot: Slot): Result =
    if (slot == SavedA) SigA else if (slot == SavedB) SigB else NoResult
  pure def invoked(prior: Calls): Calls = if (prior == Never) Once else Twice

  action appendPrior = all {
    current, s.local.gate == Active, s.local.prefix == Short,
    s' = commit(s, { ...s.local, prefix: Complete }),
  }
  // Delivery can be delayed for any length of time, including past promotion.
  // Authentication identifies the caller independently of its claimed slot.
  action deliver(caller: Writer, exact: bool, cached: bool): bool = {
    val valid = current and exact and s.local.prefix == Complete and s.local.gate == Active and
      (caller == s.local.writer or (cached and caller == Original))
    s' = if (not(valid) or s.local.slot == InFlight)
      { ...s, event: Refused }
    else if (s.local.slot == Vacant)
      { ...commit(s, { ...s.local, slot: InFlight }), work: Granted, event: Began(caller) }
    else { ...s, event: Replied({ caller: caller, signature: outcome(s.local.slot) }) }
  }
  action invoke(result: Result): bool = all {
    current, s.local.slot == InFlight, s.work == Granted, result != NoResult,
    s' = { ...s, work: if (result == SigA) ProducedA else ProducedB,
      calls: invoked(s.calls), event: Quiet },
  }
  action retain = all {
    current, s.local.slot == InFlight, s.work == ProducedA or s.work == ProducedB,
    val a = s.work == ProducedA
    s' = { ...commit(s, { ...s.local, slot: if (a) SavedA else SavedB }), work: Idle,
      first: if (s.first != NoResult) s.first else if (a) SigA else SigB },
  }
  // While the key service still owns this uninvoked operation it can confirm
  // cancellation. A lost in-flight operation has no such evidence.
  action cancel = all {
    current, s.local.slot == InFlight, s.work == Granted,
    s' = { ...commit(s, { ...s.local, slot: Vacant }), work: Idle },
  }
  action fence = all {
    current, s.local.writer == Original, s.local.gate == Active,
    s' = commit(s, { ...s.local, gate: Draining }),
  }
  action acknowledge(early: bool): bool = all {
    current, s.local.gate == Draining,
    s' = if (s.local.slot != InFlight or early) commit(s, { ...s.local, gate: Fenced })
      else { ...s, event: Refused },
  }
  action promote = all {
    current, s.local.gate == Fenced, s.local.slot != InFlight,
    s' = commit(s, { ...s.local, writer: Successor, gate: Active }),
  }

  // Losing contact pauses work. A process crash also loses any volatile
  // result. Reopen cannot convert an uncertain intent into a second dispatch.
  action disconnect = all { s.process == Serving, s' = { ...s, process: Offline, event: Quiet } }
  // The independent authority can install a fence while disconnected.
  // An admitted key operation keeps the fence from being acknowledged.
  action outsideFence = all {
    s.process == Offline, s.checkpoint.writer == Original, s.checkpoint.gate == Active,
    val gate = if (s.checkpoint.slot == InFlight) Draining else Fenced
    s' = { ...s, checkpoint: { ...s.checkpoint, gate: gate }, event: Quiet },
  }
  action crash = s' = { ...s, process: Stopped, work: Idle, event: Quiet }
  action restore(allLocal: bool): bool = all {
    s.process == Stopped,
    s' = { ...s, local: if (allLocal) opening else { ...s.local, prefix: Short }, event: Quiet },
  }
  // A reopen here has contacted the current outside authority.
  action reopen(trustLocal: bool): bool = all {
    s.process != Serving,
    s' = if (s.local == s.checkpoint or trustLocal) { ...s, process: Serving, event: Quiet }
      else { ...s, process: Stopped, work: Idle, event: Refused },
  }
  // A weaker implementation reruns the key on a retained hit but still
  // returns the saved bytes. A byte comparison alone misses that extra use.
  action resign = all {
    current, s.local.gate == Active, outcome(s.local.slot) != NoResult,
    s' = { ...s, calls: invoked(s.calls), event: Replied({ caller: s.local.writer, signature: outcome(s.local.slot) }) },
  }

  action transitions(cached: bool, trustLocal: bool, early: bool): bool = any {
    appendPrior, deliver(Original, true, cached), deliver(Successor, true, cached),
    deliver(Original, false, cached), deliver(Successor, false, cached),
    invoke(SigA), invoke(SigB), retain, cancel, fence, acknowledge(early), promote,
    disconnect, outsideFence, crash, restore(true), restore(false), reopen(trustLocal),
  }
  action step = transitions(false, false, false)
  action stepCachedPermit = transitions(true, false, false)
  action stepTrustLocal = transitions(false, true, false)
  action stepEarlyFence = transitions(false, false, true)
  action stepResign = any { step, resign }

  invariant currentOnUse = s.process != Serving or s.local == s.checkpoint
  invariant authorizedDispatch = match s.event {
    | Began(w) => current and w == s.checkpoint.writer and s.checkpoint.gate == Active
    | Replied(r) => current and r.caller == s.checkpoint.writer and s.checkpoint.gate == Active
    | _ => true
  }
  invariant fenceWaits = s.checkpoint.gate != Fenced or s.checkpoint.slot != InFlight
  invariant firstResultWins = match s.event {
    | Replied(r) => current and r.signature != NoResult and r.signature == s.first and r.signature == outcome(s.checkpoint.slot)
    | _ => true
  }
  invariant atMostOneKeyCall = s.calls != Twice
  val cachedPermitUsed = not(authorizedDispatch)
  val staleReopen = not(currentOnUse)
  val fenceBeforeResolution = not(fenceWaits)
  val repeatedKeyCall = not(atMostOneKeyCall)

  run fenceFirstTest = init.then(appendPrior).then(fence).then(acknowledge(false)).then(promote)
    .then(deliver(Original, true, false)).expect(s.event == Refused and s.calls == Never)
    .then(deliver(Successor, true, false)).expect(s.event == Began(Successor))
  run dispatchFirstTest = init.then(appendPrior).then(deliver(Original, true, false)).then(fence)
    .then(acknowledge(false)).expect(s.event == Refused).then(invoke(SigB)).then(retain)
    .then(acknowledge(false)).then(promote).then(deliver(Original, true, false))
    .expect(s.event == Refused).then(deliver(Successor, true, false))
    .expect(s.event == Replied({ caller: Successor, signature: SigB }) and s.calls == Once)
  run prefixRollbackTest = init.then(appendPrior).then(crash).then(restore(false))
    .then(reopen(false)).expect(s.event == Refused and s.process == Stopped)
  run winnerRetryTest = init.then(appendPrior).then(deliver(Original, true, false))
    .then(invoke(SigA)).then(retain).then(crash).then(reopen(false))
    .then(deliver(Original, false, false)).expect(s.event == Refused)
    .then(deliver(Original, true, false)).expect(s.event == Replied({ caller: Original, signature: SigA }) and s.calls == Once)
    .then(crash).then(restore(true)).then(reopen(false)).expect(s.event == Refused)
  run uncertainCrashTest = init.then(appendPrior).then(deliver(Original, true, false))
    .then(invoke(SigB)).then(crash).then(reopen(false)).then(deliver(Original, true, false))
    .expect(s.event == Refused and s.calls == Once).then(fence).then(acknowledge(false))
    .expect(s.event == Refused and s.checkpoint.gate == Draining)
  run authorityOutageTest = init.then(appendPrior).then(deliver(Original, true, false))
    .then(invoke(SigA)).then(disconnect).then(deliver(Original, true, false))
    .expect(s.event == Refused).then(reopen(false)).then(retain)
    .then(deliver(Original, true, false)).expect(s.event == Replied({ caller: Original, signature: SigA }) and s.calls == Once)
  run remoteFenceTest = init.then(appendPrior).then(deliver(Original, true, false))
    .then(invoke(SigA)).then(disconnect).then(outsideFence).then(reopen(false))
    .expect(s.event == Refused and s.process == Stopped and s.checkpoint.gate == Draining)
    .then(deliver(Original, true, false)).expect(s.event == Refused and s.first == NoResult)
  run grantCrashTest = init.then(appendPrior).then(deliver(Original, false, false))
    .expect(s.event == Refused and s.local.slot == Vacant).then(deliver(Original, true, false))
    .then(crash).then(reopen(false)).then(deliver(Original, true, false))
    .expect(s.event == Refused and s.local.slot == InFlight and s.calls == Never)
  run cancellationTest = init.then(appendPrior).then(deliver(Original, true, false))
    .then(fence).then(cancel).then(acknowledge(false)).then(promote)
    .expect(s.local.writer == Successor and s.local.slot == Vacant and s.calls == Never)
}
