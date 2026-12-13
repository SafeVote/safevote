import SafeVote.Format2.OpenCountDraft

/-! The two results of the SVU1 producer refer to the verified prefix supplied
    to that call. A statement covers the next contest in order. A checkpoint
    covers every open contest and commits to the exact ordered log entries. -/
namespace SafeVote.Format2.OpenCountDraft
open Profile WitnessedReports

private theorem endState {a code start rows reports}
    (verified : Counts a code start rows reports) :
    (match reports.getLast? with
      | some last => TallyLog.advance last.prior last.row
      | none => start) = rows.foldl TallyLog.advance start := by
  induction verified with
  | nil => rfl
  | @cons rs bs head rest ih =>
    rw [List.foldl_cons, ← ih]
    cases bs with
    | nil => rfl
    | cons b bs => simp only [List.getLast?_cons, Option.getD_some]

variable {pin code : Digest} {x : OpenTally.Input} {history raw : Bytes}

def Ordered (v : OpenTally.PrefixView pin code x) : Prop :=
  v.prefix.reports.map (·.signed.body.contestId) =
    ((MixInput.openContests v.closed.definition).take x.counts.length).map (·.shape.id)

/-- The next contest, its recomputed columns and write-ins, the independent
    signed sum, and the exact encoded signing request for the full byte prefix. -/
def Statement (v : OpenTally.PrefixView pin code x) (raw : Bytes) : Prop :=
  ∃ contest totals sum,
    (MixInput.openContests v.closed.definition)[x.counts.length]? = some contest ∧
    OpenTotals.count contest.shape.id contest.shape.columns v.prefix.evidence = .ok totals ∧
    sum ∈ v.prefix.sums.results ∧ sum.contest = contest.shape.id ∧
    OpenCrossCheck.Checked totals.columns sum ∧
    OpenCountStatement.encode contest totals
      (x.counts.foldl TallyLog.advance (x.beforeCounts (TallyLog.start v.closed.verified))) = .ok raw

/-- Each declared contest was covered exactly once. The checkpoint bytes
    name the pinned origin, exact number of entries, and their Merkle root. -/
def Checkpoint (v : OpenTally.PrefixView pin code x) (raw : Bytes) : Prop :=
  TallyLog.Coverage (OpenTally.declared v.closed.definition)
    (v.prefix.reports.map (·.signed.body.contestId)) ∧
  let entries := x.log.entries v.closed.base
  Log.printCheckpoint ⟨v.closed.definition.election.authorities.trust.origin,
    entries.length, Log.mth entries, []⟩ = some raw

private theorem checkpoint_ok {v : OpenTally.PrefixView pin code x}
    (ok : OpenTally.proposalText v = .ok raw) : Checkpoint v raw := by
  unfold OpenTally.proposalText at ok
  obtain ⟨covered, _, ok⟩ := Checked.bind_ok.mp ok
  dsimp only at ok
  split at ok
  · rename_i text printed
    cases Checked.pure_ok.mp ok
    exact ⟨covered.down, printed⟩
  · cases ok

private theorem success {out} (ok : next pin code history x = .ok out) :
    ∃ v, OpenTally.preparePrefix pin code history x = .ok v ∧ Ordered v ∧
      match out with
      | .statement b => Statement v b
      | .checkpoint b => Checkpoint v b := by
  unfold next at ok
  obtain ⟨v, checked, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, order, ok⟩ := Checked.bind_ok.mp ok
  refine ⟨v, checked, eq_of_beq (Checked.require_ok.mp order), ?_⟩
  split at ok
  · rename_i contest pos
    obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨totals, counted, ok⟩ := Checked.bind_ok.mp ok
    split at ok
    · rename_i sum found
      obtain ⟨compared, _, ok⟩ := Checked.bind_ok.mp ok
      obtain ⟨raw, encoded, ok⟩ := Checked.bind_ok.mp ok
      cases Checked.pure_ok.mp ok
      have same := List.find?_some found
      refine ⟨contest, totals, sum, pos, counted, List.mem_of_find?_eq_some found,
        eq_of_beq same, compared.down, ?_⟩
      rw [← endState v.prefix.signedCounts]
      cases last : v.prefix.reports.getLast? <;> simpa only [last] using encoded
    · cases ok
  · obtain ⟨raw, text, ok⟩ := Checked.bind_ok.mp ok
    cases Checked.pure_ok.mp ok
    exact checkpoint_ok text

theorem next_statement (ok : next pin code history x = .ok (.statement raw)) :
    ∃ v, OpenTally.preparePrefix pin code history x = .ok v ∧ Ordered v ∧ Statement v raw :=
  success ok

theorem next_checkpoint (ok : next pin code history x = .ok (.checkpoint raw)) :
    ∃ v, OpenTally.preparePrefix pin code history x = .ok v ∧ Ordered v ∧ Checkpoint v raw :=
  success ok

end SafeVote.Format2.OpenCountDraft
