// One bound poll and a pinned independent file identity. Abstract the digest
// by its exact preimage. For each role 0 = original A/B, 1 = vacant,
// 2 = successor C/D, 3 = retired (the successor identity remains recorded).
// assignmentRecovery separately checks admission and cross-role account reuse.
module accessWithdrawal {
  type Roles = { registrar: int, operator: int }
  pure val initial = { registrar: 0, operator: 0 }
  pure def serial(r: Roles): int = r.registrar + r.operator
  pure def position(r: Roles, role: str): int =
    if (role == "registrar") r.registrar else r.operator
  pure def holder(r: Roles, role: str): str =
    if (position(r, role) == 0) (if (role == "registrar") "A" else "B")
    else if (position(r, role) == 2) (if (role == "registrar") "C" else "D")
    else ""
  type State = {
    authority: Roles, checkpoint: Roles, journal: Roles,
    stage: str, event: str, role: str, actor: str, evidence: str,
    // Ghost high-water marks. No implementation decision consults these.
    highest: Roles,
  }
  var s: State
  action init = s' = { authority: initial, checkpoint: initial, journal: initial,
    stage: "idle", event: "start", role: "", actor: "", evidence: "", highest: initial }
  def clear: State = { ...s, role: "", actor: "", evidence: "" }
  def idle = s.stage == "idle"
  def agree = s.checkpoint == s.journal and s.authority == s.checkpoint

  // Only checked changes on three current copies. A crash loses volatile
  // observations. Neither partial write gives permission to repair a copy.
  action seal(role: str): bool = all {
    idle, agree, position(s.authority,role) < 3,
    {
      val r = s.authority
      val changed = if (role == "registrar") { ...r, registrar: r.registrar + 1 }
        else { ...r, operator: r.operator + 1 }
      s' = { ...clear, event: "seal", role: role, stage: "sealed", authority: changed,
        highest: { registrar: if (s.highest.registrar < changed.registrar) changed.registrar else s.highest.registrar,
                   operator: if (s.highest.operator < changed.operator) changed.operator else s.highest.operator } }
    },
  }
  action checkpoint = all {
    s.stage == "sealed",
    s' = { ...clear, checkpoint: s.authority, stage: "copied", event: "checkpoint" },
  }
  action journal = all {
    s.stage == "copied",
    s' = { ...clear, journal: s.checkpoint, stage: "idle", event: "journal" },
  }
  action crash = all { not(idle), s' = { ...clear, stage: "idle", event: "crash" } }

  // Restart from matching local files. Include earlier phases and a valid
  // sibling history at the same serial which withdrew the other account.
  action restore(r: Roles, erase: bool): bool = all {
    idle,
    s' = { ...clear, journal: r, checkpoint: r, event: "restore",
      authority: if (erase) r else s.authority },
  }
  action previous(role: str): bool = all {
    position(s.authority,role) > 0,
    restore(if (role == "registrar") { ...s.authority, registrar: s.authority.registrar - 1 }
      else { ...s.authority, operator: s.authority.operator - 1 },false),
  }
  action sibling = all {
    serial(s.authority) == 1,
    restore({ registrar: s.authority.operator, operator: s.authority.registrar },false),
  }

  // A fresh supervisor evaluates a single access decision. Authenticated
  // account and poll, digest equality, and serialized use are assumptions.
  action gate(role: str, actor: str, evidence: str, weak: bool): bool = all {
    idle,
    {
      val matches = if (weak) serial(s.authority) == serial(s.checkpoint)
        else s.authority == s.checkpoint
      val ok = evidence == "current" and matches and s.checkpoint == s.journal
        and holder(s.journal,role) == actor
      s' = { ...s, role: role, actor: actor, evidence: evidence, event: if (ok) "allow" else "refuse" }
    },
  }
  action exercise(weak: bool, erase: bool): bool = {
    nondet role = Set("registrar","operator").oneOf()
    any {
      seal(role), checkpoint, journal, crash, previous(role), sibling,
      restore(initial,false), all { erase, restore(initial,true) },
      {
        nondet actor = Set("A","B","C","D").oneOf()
        gate(role,actor,"current",weak)
      },
      gate("registrar","A","missing",weak), gate("operator","B","wrong-id",weak),
    }
  }
  action step = exercise(false,false)
  action stepSerial = exercise(true,false)
  action stepRollback = exercise(false,true)

  def allowed = s.event == "allow"
  invariant localChecks = allowed implies idle and s.evidence == "current"
    and s.checkpoint == s.journal and holder(s.journal,s.role) == s.actor
  invariant exactRecord = allowed implies agree
  invariant withdrawalSurvives = s.authority == s.highest
  invariant currentOnly = allowed implies holder(s.highest,s.role) == s.actor
  observation revived = allowed and s.actor == "A" and s.highest.registrar > 0

  run filed = init.then(seal("registrar"))
  run withdrawn = filed.then(checkpoint).then(journal)
  run activeTest = init.then(gate("registrar","A","current",false)).expect(allowed)
    .then(gate("operator","B","current",false)).expect(allowed)
  run missingTest = init.then(gate("registrar","A","missing",false)).expect(s.event == "refuse")
    .then(gate("operator","B","wrong-id",false)).expect(s.event == "refuse")
  run interruptedTest = filed.then(crash).then(gate("registrar","A","current",false))
    .expect(s.event == "refuse")
  run betweenTest = filed.then(checkpoint).then(crash).then(restore(initial,false))
    .then(gate("registrar","A","current",false)).expect(s.event == "refuse")
  run restoredTest = withdrawn.then(restore(initial,false))
    .then(gate("registrar","A","current",false)).expect(s.event == "refuse")
    .then(gate("operator","B","current",false)).expect(s.event == "refuse")
  run serialTest = withdrawn.then(sibling).then(gate("registrar","A","current",false))
    .expect(s.event == "refuse")
  run successionTest = withdrawn.then(seal("registrar")).then(checkpoint).then(journal)
    .then(gate("registrar","C","current",false)).expect(allowed)
    .then(seal("registrar")).then(checkpoint).then(journal).then(previous("registrar"))
    .then(gate("registrar","C","current",false)).expect(s.event == "refuse")
  run operatorTest = init.then(seal("operator")).then(checkpoint).then(journal)
    .then(seal("operator")).then(checkpoint).then(journal)
    .then(gate("operator","D","current",false)).expect(allowed)
    .then(seal("operator")).then(checkpoint).then(journal).then(previous("operator"))
    .then(gate("operator","D","current",false)).expect(s.event == "refuse")
  run weakSerialTest = withdrawn.then(sibling).then(gate("registrar","A","current",true))
    .expect(revived)
  run rollbackTest = withdrawn.then(restore(initial,true))
    .then(gate("registrar","A","current",false)).expect(revived and exactRecord)
}
