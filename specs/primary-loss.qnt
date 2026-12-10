// -*- mode: Bluespec; -*-

/// Proposed Format 2 recovery across databases, one election and one loss.
/// H is an exact witnessed history. HA extends it by the reserved packet A.
/// The retained store saves history and freeze, never unsigned reservations.
/// The failed primary is inaccessible. Its last state is ghost evidence for
/// checking safety and for modelling a *separate*, authoritative recovery
/// source if one exists. Losing contact alone does not fence a writer.
module primaryLoss {
  type Prefix = { head: str, frozen: bool }
  type Cut = { view: Prefix, slot: str }
  type State = {
    primary: Cut, kept: Prefix, lost: bool, fenced: bool,
    proof: Cut, serving: bool, carried: str, requested: str,
  }
  var s: State
  pure val witnessed = { head: "H", frozen: false }
  pure val unknown = { view: { head: "?", frozen: false }, slot: "?" }
  action init = s' = {
    primary: { view: witnessed, slot: "empty" }, kept: witnessed,
    lost: false, fenced: false, proof: unknown,
    serving: false, carried: "?", requested: "",
  }

  // The old primary can reserve before signing, commit a witnessed extension,
  // or freeze an empty slot. Saving the new prefix is a separate operation.
  action reserve = all {
    not(s.lost), s.primary == { view: witnessed, slot: "empty" },
    s' = { ...s, primary: { view: witnessed, slot: "A" } },
  }
  action commit = all {
    not(s.lost), s.primary.slot == "A",
    s' = { ...s, primary: { view: { head: "HA", frozen: false }, slot: "empty" } },
  }
  action freeze = all {
    not(s.lost), s.primary.slot == "empty", not(s.primary.view.frozen),
    s' = { ...s, primary: { ...s.primary, view: { ...s.primary.view, frozen: true } } },
  }
  action retain = all { not(s.lost), s' = { ...s, kept: s.primary.view } }
  action lose = all { not(s.lost), s' = { ...s, lost: true } }

  // Assume an independent authority permanently stops old writes and signing.
  // Only after that cut may an independent, complete record attest the last
  // state, including either the exact reservation or positive proof of none.
  action fence = all { s.lost, s' = { ...s, fenced: true } }
  action attest = all {
    s.fenced, not(s.serving), s' = { ...s, proof: s.primary },
  }
  // No direct read of primary here. The weaker rule treats a missing
  // certificate as an empty slot, even after successfully fencing.
  action promote(prefixOnly: bool): bool = {
    val proof = if (prefixOnly) { view: s.kept, slot: "empty" } else s.proof
    s' = if (s.lost and s.fenced and not(s.serving) and not(s.kept.frozen) and
             proof.view == s.kept and proof.slot != "?")
      { ...s, serving: true, carried: proof.slot } else s
  }
  // Stop at the first request to sign on the new primary.
  action request(p: str): bool =
    s' = if (s.serving and s.requested == "" and (s.carried == "empty" or s.carried == p))
      { ...s, requested: p } else s

  action attempt(prefixOnly: bool): bool = any {
    reserve, commit, freeze, retain, lose, fence,
    all { not(prefixOnly), attest },
    promote(prefixOnly), request("A"), request("B"),
  }
  action step = attempt(false)
  action stepPrefixOnly = attempt(true)

  invariant fencedFirst = s.serving implies s.fenced
  invariant markerRespected = s.kept.frozen implies not(s.serving)
  invariant currentHead = s.serving implies s.kept.head == s.primary.view.head
  invariant freezePreserved = s.serving implies not(s.primary.view.frozen)
  invariant knownReservation = s.serving implies s.proof != unknown and s.carried == s.primary.slot
  invariant noRivalRequest = s.requested != "" implies
    s.primary.slot == "empty" or s.requested == s.primary.slot

  observation rivalAfterLoss = s.primary.slot == "A" and s.requested == "B"
  observation staleAfterLoss = s.serving and s.primary.view.head != s.kept.head
  observation reopenedAfterLoss = s.serving and s.primary.view.frozen and
    s.primary.view.head == s.kept.head

  // Both losses below leave exactly the same observation before attestation.
  val sameEvidence = s.lost and s.fenced and s.kept == witnessed and s.proof == unknown
  run emptySlotTest = init.then(lose).then(promote(false)).expect(not(s.serving))
    .then(fence).expect(sameEvidence).then(promote(false)).expect(not(s.serving))
    .then(attest).then(promote(false)).then(request("B")).expect(s.requested == "B")
  run lostReservationTest = init.then(reserve).then(lose).then(fence).expect(sameEvidence)
    .then(promote(false)).expect(not(s.serving)).then(attest).then(promote(false))
    .then(request("B")).expect(s.requested == "").then(request("A")).expect(s.requested == "A")
  run prefixOnlyTest = init.then(reserve).then(lose).then(fence).expect(sameEvidence)
    .then(promote(true)).then(request("B")).expect(rivalAfterLoss)
  run staleHeadTest = init.then(reserve).then(commit).then(lose).then(fence)
    .then(attest).then(promote(false)).expect(not(s.serving))
  run retainedHeadTest = init.then(reserve).then(commit).then(retain).then(lose)
    .then(fence).then(attest).then(promote(false)).expect(s.serving and s.kept.head == "HA")
  run retainedFreezeTest = init.then(freeze).then(retain).then(lose).then(fence)
    .then(attest).then(promote(false)).expect(s.kept.frozen and not(s.serving))
  run unsavedFreezeTest = init.then(freeze).then(lose).then(fence).expect(sameEvidence)
    .then(attest).then(promote(false)).expect(not(s.kept.frozen) and not(s.serving))
}
