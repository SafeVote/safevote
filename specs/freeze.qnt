// -*- mode: Bluespec; -*-

/// Freeze one synthetic election in remote/format2/store.ts. The two
/// recording workers share the write transaction with a coordinator.
/// Exact prefixes stand for verified heads. A mismatched expected head
/// fails before the transaction. No rollback of durable state is modelled.
module freeze {
  import recording.* from "./recording"

  type Frozen = { expected: List[str], snapshot: Store }
  type Gate = {
    frozen: bool,                 // durable SQLite latch
    target: Set[List[str]],       // coordinator's volatile, verified snapshot
    success: bool,                // most recent freeze response
    observed: Set[Frozen],         // history of successful freezes, never read by the service
  }
  var gate: Gate

  action initFreeze = all {
    init,
    gate' = { frozen: false, target: Set(), success: false, observed: Set() },
  }

  /// Check the requested head outside the write transaction. A stale
  /// request has no effect. A verified request can race the next commit.
  action inspect(current: bool): bool = all {
    gate.target == Set(),
    gate' = { ...gate, success: false, target: if (current) Set(s.db.prefix) else Set() },
    s' = s,
  }

  /// Recheck the head and durable reservation under the same write lock.
  action seal = {
    val ok = gate.target.contains(s.db.prefix) and s.db.pending == Set()
    val attempt = gate.target.map(h => { expected: h, snapshot: s.db })
    all {
      gate.target != Set(),
      gate' = { frozen: gate.frozen or ok, target: Set(), success: ok,
        observed: if (ok) gate.observed.union(attempt) else gate.observed },
      s' = s,
    }
  }

  /// Both cache lookups precede refusal for a frozen store, including
  /// the lookup inside a reservation transaction racing with a commit.
  action arrive(w: int, p: str, current: bool): bool = all {
    submit(w, p, current and not(gate.frozen)), gate' = gate,
  }
  action claim(w: int): bool = all {
    gate' = gate,
    if (not(gate.frozen)) reserve(w)
    else match s.workers.get(w) {
      | Proposed(c) => s' = { ...s, workers: s.workers.set(w, begin(s.db, c.packet, false)) }
      | _ => all { false, s' = s }
    },
  }
  action crash = all { restart, gate' = { ...gate, success: false, target: Set() } }

  action stepFreeze = {
    nondet w = workers.oneOf()
    nondet p = Set("A","B").oneOf()
    any {
      inspect(true), inspect(false), seal, crash,
      arrive(w, p, true), arrive(w, p, false), claim(w),
      all {
        gate' = gate,
        any { resume(w), witness(w, "matching"), witness(w, "lost"), commit(w), deliver(w), lose(w) },
      },
    }
  }

  invariant frozenForever = gate.frozen == (gate.observed != Set())
  invariant verifiedHeadOnly = gate.observed.forall(f => f.expected == f.snapshot.prefix)
  invariant frozenEvidenceFixed = gate.observed.forall(f =>
    f.snapshot == s.db and f.snapshot.pending == Set())
  invariant exactWhenFrozen = not(gate.frozen) or Set("A","B").forall(p =>
    if (s.db.saved.keys().contains(p)) begin(s.db, p, false) == Sending(s.db.saved.get(p))
    else begin(s.db, p, false) == Idle)

  run freezeDuringProposalTest = initFreeze.then(arrive(1,"A",true))
    .then(inspect(true)).then(seal).expect(gate.frozen)
    .then(claim(1)).expect(s.workers == idle and s.reserved == Set())
    .then(crash).then(arrive(2,"B",true)).expect(gate.frozen and s.workers == idle)
    .then(inspect(true)).then(seal).expect(gate.success and gate.observed.size() == 1)

  run freezePendingTest = initFreeze.then(inspect(true))
    .then(arrive(1,"A",true)).then(claim(1)).then(seal).expect(not(gate.frozen))
    .then(crash).then(inspect(true)).then(seal)
    .expect(not(gate.frozen) and s.db.pending == Set(first))

  run freezeAfterCommitTest = initFreeze.then(arrive(1,"A",true)).then(arrive(2,"A",true))
    .then(claim(1)).then(inspect(true))
    .then(all { witness(1,"matching"), gate' = gate }).then(all { commit(1), gate' = gate })
    .then(seal).expect(not(gate.frozen))
    .then(inspect(false)).expect(gate.target == Set())
    .then(inspect(true)).then(seal).expect(gate.frozen)
    .then(claim(2)).expect(s.workers.get(2) == Sending(receipt))
    .then(crash).then(arrive(1,"A",false)).expect(s.workers.get(1) == Sending(receipt))
    .then(all { deliver(1), gate' = gate }).expect(s.released == Set(receipt))
}
