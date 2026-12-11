import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.Disposition

/-! # Compare a witnessed admission with a completed tally

Compare the original entries through the signed voting boundary. The history
finding describes the entire saved admission. The ballot finding concerns
only the selected entry and its verified final disposition.
-/
namespace SafeVote.Format2.Dispute
open Profile

inductive History where
  | consistent | extendsPastClose | divergent
  deriving DecidableEq, Repr

inductive Ballot where
  | outsideClose | slotConflict | counted | excluded
  deriving DecidableEq, Repr

structure Finding where
  history : History
  ballot : Ballot
  firstDifference : Option Nat
  deriving DecidableEq, Repr

private def compareFrom (i : Nat) : List Bytes → List Bytes → History × Option Nat
  | [], _ => (.consistent, none)
  | _ :: _, [] => (.extendsPastClose, some i)
  | a :: as, f :: fs =>
    if a == f then compareFrom (i + 1) as fs else (.divergent, some i)

/-- The first unequal entry takes precedence over excess length. -/
def compareHistory (admission voting : List Bytes) : History × Option Nat :=
  compareFrom 0 admission voting

/-- Exact alternatives for a comparison starting at a given log position.
    In a divergence both entries exist and their entire earlier prefixes agree. -/
inductive Classified (admission voting : List Bytes) (offset : Nat) : History × Option Nat → Prop where
  | consistent (shared : voting.take admission.length = admission) :
      Classified admission voting offset (.consistent, none)
  | extendsPastClose (shared : admission.take voting.length = voting)
      (excess : voting.length < admission.length) :
      Classified admission voting offset (.extendsPastClose, some (voting.length + offset))
  | divergent (i : Nat) (shared : admission.take i = voting.take i)
      (inAdmission : i < admission.length) (inVoting : i < voting.length)
      (different : admission[i]? ≠ voting[i]?) :
      Classified admission voting offset (.divergent, some (i + offset))

private theorem compareFrom_classified (admission voting : List Bytes) (offset : Nat) :
    Classified admission voting offset (compareFrom offset admission voting) := by
  induction admission generalizing voting offset with
  | nil => exact .consistent rfl
  | cons a as ih =>
    cases voting with
    | nil => simpa [compareFrom] using
        (Classified.extendsPastClose (admission := a :: as) (voting := []) (offset := offset)
          rfl (Nat.zero_lt_succ _))
    | cons f fs =>
      by_cases same : a = f
      · subst f
        simp only [compareFrom, beq_self_eq_true, ite_true]
        have classified := ih fs (offset + 1)
        generalize compareFrom (offset + 1) as fs = result at classified ⊢
        cases classified with
        | consistent shared => exact .consistent (congrArg (a :: ·) shared)
        | extendsPastClose shared excess =>
          simpa [List.length_cons, Nat.add_right_comm, Nat.add_assoc] using
            (Classified.extendsPastClose (admission := a :: as) (voting := a :: fs) (offset := offset)
              (congrArg (a :: ·) shared) (Nat.succ_lt_succ excess))
        | divergent i shared ha hf different =>
          simpa [Nat.add_right_comm, Nat.add_assoc] using
            (Classified.divergent (admission := a :: as) (voting := a :: fs) (offset := offset)
              (i + 1) (congrArg (a :: ·) shared) (Nat.succ_lt_succ ha)
              (Nat.succ_lt_succ hf) (by simpa using different))
      · simpa [compareFrom, same] using
          (Classified.divergent (admission := a :: as) (voting := f :: fs) (offset := offset)
            0 rfl (Nat.zero_lt_succ _) (Nat.zero_lt_succ _) (by simpa using same))

theorem compareHistory_classified (admission voting : List Bytes) :
    Classified admission voting 0 (compareHistory admission voting) :=
  compareFrom_classified admission voting 0

/-- Only a difference before the selected position leaves its bytes unchecked. -/
def slotConflict (admission voting : List Bytes) (position : Nat) : History × Option Nat → Bool
  | (.divergent, some i) =>
    i == position || (i < position && admission[position]? != voting[position]?)
  | _ => false

private theorem take_eq_at {a f : List Bytes} {p i : Nat}
    (shared : a.take i = f.take i) (before : p < i) : a[p]? = f[p]? := by
  simpa [List.getElem?_take, before] using congrArg (fun xs => xs[p]?) shared

/-- Within the overlap the ballot conflict check returns precisely inequality
    of the two raw entries at the selected position, for every history outcome. -/
theorem slotConflict_iff {admission voting : List Bytes} {p : Nat}
    (inAdmission : p < admission.length) (inVoting : p < voting.length) :
    slotConflict admission voting p (compareHistory admission voting) = true ↔
      admission[p]? ≠ voting[p]? := by
  have classified := compareHistory_classified admission voting
  generalize compareHistory admission voting = result at classified ⊢
  cases classified with
  | consistent shared =>
    have eq := congrArg (fun xs => xs[p]?) shared
    simp [inAdmission] at eq
    simp [slotConflict, eq]
  | extendsPastClose shared _ =>
    have eq := congrArg (fun xs => xs[p]?) shared
    simp [inVoting] at eq
    simp [slotConflict, eq]
  | divergent i shared _ _ different =>
    by_cases same : i = p
    · subst i
      simp [slotConflict, different]
    · by_cases later : p < i
      · simp [slotConflict, same, Nat.not_lt_of_ge (Nat.le_of_lt later), take_eq_at shared later]
      · have prior : i < p := by omega
        simp [slotConflict, same, prior]

/-- A disagreement after the selected slot preserves its bytes and leaves
    that ballot's status to the verified final disposition. -/
theorem slot_before_divergence {admission voting : List Bytes} {p i : Nat}
    (found : compareHistory admission voting = (.divergent, some i)) (before : p < i) :
    admission[p]? = voting[p]? ∧
      slotConflict admission voting p (compareHistory admission voting) = false := by
  have classified := compareHistory_classified admission voting
  rw [found] at classified ⊢
  cases classified with
  | divergent j shared _ _ _ =>
    have earlier : p < j := before
    exact ⟨take_eq_at shared earlier, by
      simp [slotConflict, Nat.ne_of_gt earlier, Nat.not_lt_of_ge (Nat.le_of_lt earlier)]⟩

private def disposition (closed : Lifecycle.Checked d code base)
    (position : Nat) (tracker : Digest) (revision : UInt64) : Check Ballot := do
  let some row := (Disposition.ballots closed).find? (fun row => row.position == position)
    | throw "row.missing"
  require (row.tracker == tracker.val && row.revision == revision) "row.missing"
  return if row.counted then .counted else .excluded

private def selectReceipt {pin code : Digest} {input : AdmissionWire.Input}
    (admitted : AdmissionReport.Checked .test pin code input) (position : Nat)
    (tracker : Digest) (revision : UInt64) : Check AmendedScan.Receipt := do
  let [receipt] := admitted.receipts.filter (fun receipt => receipt.position == position)
    | throw "row.missing"
  require (receipt.tracker == tracker && receipt.header.revision == revision) "row.missing"
  return receipt

/-- Compare the authenticated receipt with the pre-close log. The signed
    voting size excludes the voting-close row. -/
private def compareReceipt {pin code : Digest} (original : List Bytes)
    (receipt : AmendedScan.Receipt) (view : TallyReport.View .test pin code) : Check Finding := do
  let n := view.closed.voting.body.size.toNat
  let voting := (view.base.snapshot.rows.take n).map RollPrefix.Row.raw
  let (history, first) := compareHistory original voting
  let position := receipt.position
  let ballot ← if position ≥ n then pure Ballot.outsideClose else do
    if slotConflict original voting position (history, first) then pure Ballot.slotConflict
    else disposition view.closed position receipt.tracker receipt.header.revision
  return ⟨history, ballot, first⟩

def verify (pin code : Digest) (position : Nat) (tracker : Digest) (revision : UInt64)
    (admission final : Bytes) : Check Finding := do
  let input ← AdmissionWire.read admission
  let admitted ← AdmissionReport.verify .test pin code input
  let view ← TallyReport.read .test pin code final
  require (input.rules.locked == view.raw) "log.definition-conflict"
  let receipt ← selectReceipt admitted position tracker revision
  compareReceipt input.rules.entries receipt view

inductive SourceFinding where
  | verified (finding : Finding)
  | invalid (reason : String)
  | unavailable
  deriving DecidableEq, Repr

inductive FinalAgreement where
  | agreed
  | conflict (reason : String)
  | unavailable
  deriving DecidableEq, Repr

structure TwoReport where
  first : SourceFinding
  second : SourceFinding
  agreement : FinalAgreement
  deriving DecidableEq, Repr

private abbrev SourceResult (pin code : Digest) :=
  Option (Check (TallyReport.View .test pin code × Finding))

private def sourceFinding {pin code : Digest} : SourceResult pin code → SourceFinding
  | none => .unavailable
  | some (.error reason) => .invalid reason
  | some (.ok (_, finding)) => .verified finding

private def readShared (pin code : Digest) (position : Nat) (tracker : Digest) (revision : UInt64)
    (admission : Bytes) : Check (AdmissionWire.Input × AmendedScan.Receipt) := do
  let input ← AdmissionWire.read admission
  let admitted ← AdmissionReport.verify .test pin code input
  return (input, ← selectReceipt admitted position tracker revision)

private def compareTwo (pin code : Digest) (input : AdmissionWire.Input)
    (receipt : AmendedScan.Receipt) (first second : Option Bytes) : TwoReport := Id.run do
  let readSource := fun packet => do
    let view ← TallyReport.read .test pin code packet
    require (input.rules.locked == view.raw) "log.definition-conflict"
    let finding ← compareReceipt input.rules.entries receipt view
    return (view, finding)
  let left : SourceResult pin code := first.map readSource
  let right : SourceResult pin code := second.map readSource
  let agreement := match left, right with
    | some (.ok (a, _)), some (.ok (b, _)) =>
      match Agreement.verify a.tally b.tally with
      | .ok _ => FinalAgreement.agreed
      | .error reason => FinalAgreement.conflict reason
    | _, _ => FinalAgreement.unavailable
  return ⟨sourceFinding left, sourceFinding right, agreement⟩

/-- Authenticate the shared evidence and selector once. Each source has its
    own result. Compare final histories only when both signed views verify. -/
def verifyTwo (pin code : Digest) (position : Nat) (tracker : Digest) (revision : UInt64)
    (admission : Bytes) (first second : Option Bytes) : Check TwoReport :=
  (readShared pin code position tracker revision admission).map fun (input, receipt) =>
    compareTwo pin code input receipt first second

/-- Changing either final, including removing it or replacing it with damaged
    bytes, preserves the other source's entire finding or the shared refusal. -/
theorem verifyTwo_source_independence (pin code : Digest) (position : Nat) (tracker : Digest)
    (revision : UInt64) (admission : Bytes) (first second other : Option Bytes) :
    (verifyTwo pin code position tracker revision admission first second).map TwoReport.first =
      (verifyTwo pin code position tracker revision admission first other).map TwoReport.first ∧
    (verifyTwo pin code position tracker revision admission first second).map TwoReport.second =
      (verifyTwo pin code position tracker revision admission other second).map TwoReport.second := by
  cases h : readShared pin code position tracker revision admission with
  | error => simp [verifyTwo, h, Except.map]
  | ok data =>
    obtain ⟨input, receipt⟩ := data
    simp [verifyTwo, h, Except.map, compareTwo]

end SafeVote.Format2.Dispute
