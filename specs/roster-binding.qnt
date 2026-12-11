// After rosterEnrollment: both journals hold the exact signed claim a.
// The supervisor supplies genuine post-enrollment poll bytes. X and Y are
// distinct complete bindings for that scope. An access check includes the
// matching independently initialized poll and both original active accounts.
// No role grant, device delivery or cryptographic operation is modeled.
module rosterBinding {
  import rosterApproval.a from "./roster-approval"
  import rosterRecovery.initial from "./roster-recovery"
  import rosterRecovery.approved from "./roster-recovery"
  import rosterRecovery.key from "./roster-recovery"

  type BindingState = {
    custodian: str, journal: str, marker: bool, writing: bool, floor: str,
    term: int, revision: int, revoked: bool, event: str,
    // Observations survive all restores. At most two binding decisions.
    history: List[str], requested: str,
  }
  var b: BindingState
  action init = b' = { custodian: "", journal: "", marker: false, writing: false,
    floor: "", term: 0, revision: 1, revoked: false, event: "start", history: [], requested: "" }
  val denied = { ...b, event: "denied" }
  val current = b.floor == "" or b.floor == b.custodian
  val eligible = key(b.term) == a.policy.issuer and
    approved(a, { ...initial, revision: b.revision })
  val unbound = not(b.marker) and b.journal == ""

  // Independent compare-and-set under the local writer lock. Even a retry
  // with identical bytes must not create a second binding or finish a gap.
  action bind(poll: str, matching: bool): bool = all {
    not(b.writing), b.history.length() < 2,
    b' = if (current and b.custodian == "" and unbound and eligible and matching and not(b.revoked))
      { ...b, custodian: poll, writing: true, history: b.history.append(poll),
        requested: poll, event: "bind" } else denied,
  }
  action save = all {
    b.writing,
    b' = { ...b, marker: true, journal: b.custodian, writing: false, event: "save" },
  }
  // Readback is separate. A withdrawal after the first check can leave a
  // committed poll without a successful return to the caller.
  action readBound(poll: str, matching: bool): bool = all {
    not(b.writing),
    b' = if (current and b.custodian == poll and b.journal == poll and b.marker and
             eligible and matching and not(b.revoked))
      { ...b, requested: poll, event: "read" } else denied,
  }
  action readBefore(localOnly: bool): bool = all {
    not(b.writing),
    b' = if (current and unbound and (localOnly or b.custodian == ""))
      { ...b, event: "before" } else denied,
  }
  action correct = all {
    b.revision == 1,
    b' = if (current and b.custodian == "") { ...b, revision: 2, event: "correct" } else denied,
  }
  action withdraw = all { b.term == 0, b' = { ...b, term: 1, event: "withdraw" } }
  action revoke = all { not(b.revoked), b' = { ...b, revoked: true, event: "revoke" } }
  action crash = b' = { ...b, writing: false, event: "restart" }
  action loseMarker = all {
    b.marker, b' = { ...b, marker: false, event: "marker" },
  }
  action restoreLocal = b' = { ...b, writing: false, journal: "", marker: false, event: "local" }

  // Acquiring the reviewer's trusted floor is a distinct step. Only test
  // simultaneous journal restores after the reviewer has learned the bind.
  action retain = all {
    current, b.custodian != "", b' = { ...b, floor: b.custodian, event: "pin" },
  }
  action restorePair(loseFloor: bool): bool = all {
    b.floor != "", current,
    b' = { ...b, writing: false, journal: "", marker: false, custodian: "",
      floor: if (loseFloor) "" else b.floor, event: "pair" },
  }
  action exercise(localOnly: bool, loseFloor: bool): bool = any {
    bind("X",true), bind("Y",true), bind("X",false), save,
    readBefore(localOnly), readBound("X",true), readBound("Y",true), readBound("X",false),
    correct, withdraw, revoke, crash, loseMarker, restoreLocal, retain, restorePair(loseFloor),
  }
  action step = exercise(false,false)
  action stepLocal = exercise(true,false)
  action stepRollback = exercise(false,true)

  invariant singleBinding = b.history.length() <= 1
  invariant terminal = (b.event == "before" or b.event == "correct") implies b.history == []
  invariant priorRequired = Set("before","correct","bind","read").contains(b.event) implies current
  invariant exactCommit = b.event == "save" implies
    b.marker and b.journal != "" and b.journal == b.custodian
  invariant checkedRead = b.event == "read" implies
    b.marker and b.journal == b.requested and b.custodian == b.requested
  invariant currentRoles = (b.event == "bind" or b.event == "read") implies
    eligible and not(b.revoked)
  observation reopened = b.event == "before" and b.custodian != ""
  observation replaced = b.history == ["X","Y"]

  run first = init.then(bind("X",true))
  run bound = first.then(save)
  run inspectionTest = bound.then(crash).then(bind("X",true)).expect(b.event == "denied")
    .then(readBound("X",true)).expect(b.event == "read")
    .then(readBound("Y",true)).expect(b.event == "denied")
  run interruptedTest = first.then(crash).then(bind("X",true)).expect(b.event == "denied")
    .then(readBefore(false)).expect(b.event == "denied")
    .then(readBound("X",true)).expect(b.event == "denied" and unbound)
  run restoreTest = bound.then(loseMarker).then(readBefore(false)).expect(b.event == "denied")
    .then(restoreLocal).then(readBefore(false)).expect(b.event == "denied")
    .then(correct).expect(b.event == "denied").then(bind("Y",true)).expect(b.event == "denied")
  run accessTest = init.then(bind("X",false)).expect(b.history == [])
    .then(bind("X",true)).then(revoke).then(save).then(readBound("X",true))
    .expect(b.event == "denied" and b.marker)
  run staleClaimTest = init.then(correct).then(bind("X",true)).expect(b.history == [])
  run withdrawnTest = bound.then(withdraw).then(readBound("X",true))
    .expect(b.event == "denied" and b.custodian == "X")
  run reviewed = bound.then(retain)
  run priorTest = reviewed.then(restorePair(false)).then(readBefore(false))
    .expect(b.event == "denied").then(bind("Y",true)).expect(b.event == "denied")
  run localOnlyTest = bound.then(restoreLocal).then(readBefore(true)).expect(reopened)
  run fullRollbackTest = reviewed.then(restorePair(true)).then(readBefore(false))
    .expect(b.event == "before").then(bind("Y",true)).expect(replaced)
}
