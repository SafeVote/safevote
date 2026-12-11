// -*- mode: Bluespec; -*-

/// One poll, one signed opening, one position and two rival packets.
/// "" means no child of the opening, no pending packet or no active writer.
/// A and B represent exact bytes including the replacement credential, if
/// any. A verified child identifies its packet. The independent journal
/// never rolls back. Its mutations serialize, with no automatic repairs.
/// One witness request can outlive a fence. Clock, freeze, custody of keys,
/// consensus, malicious signers and eventual progress are outside the bound.
module reservationJournal {
  type State = {
    owner: str, serial: int, online: bool, pending: str, kept: str,
    slot: str, head: str, writing: bool, signer: str, packet: str,
    // Observations only. The first intent and signing requests survive a
    // restore so that a second, rival signature cannot go unnoticed.
    first: str, requested: Set[str], event: str, actor: str, reply: str,
  }
  var s: State
  pure val writers = Set("old", "new")
  pure val packets = Set("A", "B")
  action init = s' = {
    owner: "old", serial: 0, online: true, pending: "", kept: "",
    slot: "", head: "", writing: false, signer: "", packet: "",
    first: "", requested: Set(), event: "init", actor: "", reply: "",
  }
  pure def mark(x: State, event: str): State = { ...x, event: event, actor: "", reply: "" }
  val refused = mark(s, "refused")
  val aligned = s.head == s.kept and s.slot == s.pending
  pure def authorized(x: State, w: str): bool = x.online and x.owner == w

  // The intent is written under the primary lock, before its transaction
  // commits. Losing that transaction leaves a detectable discrepancy.
  action reserve(w: str, p: str): bool = all {
    not(s.writing),
    s' = if (authorized(s,w) and aligned and s.head == "" and s.slot == "")
      { ...mark(s,"reserve"), pending: p, serial: s.serial + 1, writing: true,
        actor: w, first: if (s.first == "") p else s.first }
      else refused,
  }
  action install = all {
    s.writing,
    s' = { ...mark(s,"install"), writing: false, slot: s.pending },
  }
  action restart = s' = { ...mark(s,"restart"), writing: false, signer: "", packet: "" }
  action restore = all {
    not(s.writing), s.head == "", s.slot != "",
    s' = { ...mark(s,"restore"), slot: "", signer: "", packet: "" },
  }
  action availability(up: bool): bool =
    s' = { ...mark(s, if (up) "online" else "offline"), online: up }

  // Recheck the journal before the witness call. The old writer may still
  // receive a reply after the new generation takes over.
  action sign(w: str, bypass: bool): bool = all {
    not(s.writing), s.signer == "",
    s' = if (s.owner == w and s.slot != "" and
             (if (s.online) aligned else bypass))
      { ...mark(s,"sign"), signer: w, actor: w, packet: s.slot,
        requested: s.requested.union(Set(s.slot)) }
      else refused,
  }
  action finish(unfenced: bool): bool = {
    val done = { ...s, signer: "", packet: "" }
    all {
      s.signer != "", not(s.writing),
      s' = if (s.online and aligned and s.slot == s.packet and
               (s.owner == s.signer or unfenced))
        { ...mark(done,"finish"), head: s.packet, slot: "", actor: s.signer }
        else mark(done,"refused"),
    }
  }
  // A verified one-step append consumes precisely the journalled intent.
  // The receipt remains unavailable until this separate commit succeeds.
  action acknowledge(w: str): bool = all {
    not(s.writing),
    s' = if (authorized(s,w) and s.kept == "" and s.head != "" and
             s.head == s.pending and s.slot == "")
      { ...mark(s,"acknowledge"), kept: s.head, pending: "", serial: s.serial + 1, actor: w }
      else refused,
  }
  action retry(w: str, p: str): bool = all {
    not(s.writing),
    s' = if (authorized(s,w) and aligned and s.head == p)
      { ...mark(s,"retry"), actor: w, reply: p } else refused,
  }

  // One explicit fence. Promotion needs the exact observed primary cut,
  // including evidence that no reservation exists when the slot is empty.
  action fence = all {
    not(s.writing),
    s' = if (s.online and s.owner == "old")
      { ...mark(s,"fence"), owner: "", serial: s.serial + 1 } else refused,
  }
  action promote(headOnly: bool): bool = all {
    not(s.writing),
    s' = if (s.online and s.owner == "" and s.head == s.kept and
             (headOnly or s.slot == s.pending))
      { ...mark(s,"promote"), owner: "new", serial: s.serial + 1, pending: s.slot }
      else refused,
  }

  action attempt(headOnly: bool, unfenced: bool, bypass: bool): bool = any {
    { nondet w = writers.oneOf()
      nondet p = packets.oneOf()
      any { reserve(w,p), sign(w,bypass), acknowledge(w), retry(w,p) } },
    install, restart, restore, availability(false), availability(true),
    finish(unfenced), fence, promote(headOnly),
  }
  action step = attempt(false,false,false)
  action stepHeadOnly = attempt(true,false,false)
  action stepUnfenced = attempt(false,true,false)
  action stepOffline = attempt(false,false,true)

  invariant intentPreserved = s.first == "" or s.pending == s.first or s.kept == s.first
  invariant currentWriter = s.actor == "" or s.actor == s.owner
  invariant authorityRequired = s.actor != "" implies s.online
  invariant matchingBeforeSign = s.event == "sign" implies
    aligned and s.packet == s.pending and s.packet != ""
  invariant noRivalRequest = s.requested.size() <= 1
  invariant acknowledgedReply = s.reply != "" implies s.reply == s.head and s.reply == s.kept
  observation rivalAfterRestore = s.requested.size() == 2
  observation retiredCommit = s.event == "finish" and s.owner == "new" and s.actor == "old"
  observation offlineSignature = s.event == "sign" and not(s.online)

  run sameHeadTest = init.then(reserve("old","A")).then(install).then(sign("old",false))
    .then(restore).then(fence).then(promote(false))
    .expect(s.event == "refused" and s.owner == "" and s.pending == "A" and s.slot == "")
  run interruptedTest = init.then(reserve("old","A")).then(restart)
    .then(reserve("old","B")).then(sign("old",false))
    .expect(s.pending == "A" and s.slot == "" and s.requested == Set())
  run outageRetryTest = init.then(reserve("old","A")).then(install)
    .then(availability(false)).then(sign("old",false)).expect(s.requested == Set())
    .then(availability(true)).then(sign("old",false)).then(finish(false))
    .then(availability(false)).then(acknowledge("old")).expect(s.kept == "" and s.pending == "A")
    .then(availability(true)).then(acknowledge("old")).then(restart)
    .then(retry("old","A")).expect(s.reply == "A")
  run fencedSignerTest = init.then(reserve("old","A")).then(install).then(sign("old",false))
    .then(fence).then(promote(false)).then(finish(false)).expect(s.event == "refused")
    .then(sign("new",false)).then(finish(false)).then(acknowledge("new"))
    .then(retry("new","A")).expect(s.reply == "A" and s.requested == Set("A"))
  run headOnlyTest = init.then(reserve("old","A")).then(install).then(sign("old",false))
    .then(restore).then(fence).then(promote(true))
    .then(reserve("new","B")).then(install).then(sign("new",false)).expect(rivalAfterRestore)
  run unfencedTest = init.then(reserve("old","A")).then(install).then(sign("old",false))
    .then(fence).then(promote(false)).then(finish(true)).expect(retiredCommit)
  run offlineTest = init.then(reserve("old","A")).then(install)
    .then(availability(false)).then(sign("old",true)).expect(offlineSignature)
}
