import SafeVote.Format2.Audit
import SafeVote.Format2.OpeningEvidenceSound

/-! # Opening statements in an audited snapshot (§9.5)

Use the same pinned definition, replayed ceremony and witnessed entries as
the admission audit. Only the interleaved statement bodies are additional
input. A snapshot can contain no statements or fewer than a quorum. This
check does not determine when the statements were made or authorize opening. -/
namespace SafeVote.Format2.WitnessedOpening
open Profile

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin : Digest} {raw : Bytes}
    {d : Definition.Checked caps mode pin raw} {expected : Digest} {x : Audit.Input}
    {scope : Bool}

structure Checked (audit : Audit.Checked d expected x scope) (bodies : List Bytes) where
  evidence : OpeningEvidence.Checked d.election.authorities expected audit.result.keys
    (x.rows.map RollPrefix.Row.raw) bodies

/-- The audit has already checked the lock against the expected election
    code. There is no second choice of log, authority block or share keys. -/
def verify (audit : Audit.Checked d expected x scope) (bodies : List Bytes) :
    Check (Checked audit bodies) := do
  let checked ← OpeningEvidence.verify d.election.authorities expected audit.result.keys
    (x.rows.map RollPrefix.Row.raw) bodies
  return ⟨checked⟩

variable {audit : Audit.Checked d expected x scope} {bodies : List Bytes}

/-- The election code binds the replayed keys. The signed snapshot covers
    every entry used to find the reports and every supplied body is paired. -/
theorem Checked.witnessed (c : Checked audit bodies) :
    let entries := x.rows.map RollPrefix.Row.raw
    let log := audit.view.witnessed.log
    ElectionContext.election pin (ContestProof.digest x.rollHead)
      audit.result.digest audit.result.keys = expected ∧
    d.election.authorities.trust.verify x.note = .ok log ∧
    entries.length = log.checkpoint.size ∧ Log.mth entries = log.checkpoint.root ∧
    (OpeningEvidence.reports entries).length = bodies.length ∧
    ∀ p ∈ (OpeningEvidence.reports entries).zip bodies,
      OpeningEvidence.Bound d.election.authorities expected audit.result.keys entries p :=
  ⟨audit.pins.2.2, audit.view.witnessed.signed,
    by rw [List.length_map]; exact audit.view.witnessed.length, audit.view.witnessed.root,
    c.evidence.trace.coverage.1, c.evidence.authenticated⟩

/-- A readiness quorum and the checkpoint quorum count distinct positions
    in their respective rosters, under the same pinned definition. -/
theorem Checked.quorums (c : Checked audit bodies) (ready : c.evidence.ready.quorum = true) :
    let a := d.election.authorities
    let witnesses := audit.view.witnessed.log.cosigners
    let guardians := c.evidence.ready.indices
    a.witnessThreshold.toNat ≤ witnesses.length ∧ witnesses.Nodup ∧
    a.threshold.toNat ≤ guardians.length ∧ guardians.Nodup ∧
    guardians ⊆ a.guardians.map (·.index) := by
  obtain ⟨enough, distinct, _⟩ := Log.quorum_met (Log.verify_of_trust audit.view.witnessed.signed).2
  obtain ⟨unique, roster, _, threshold, _⟩ := c.evidence.ready.quorum_bound ready
  exact ⟨enough, distinct, threshold, unique, roster⟩

end SafeVote.Format2.WitnessedOpening
