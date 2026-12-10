import SafeVote.Format2.Tally

/-! # Compare two already verified integer tallies

Both replays must use the same mode, definition pin and election code.
Compare original entries in order, including both close entries, and the
signed close bodies themselves. A checkpoint can carry fresh cosignatures.
Agreement establishes neither independent sources nor freshness. -/

namespace SafeVote.Format2.Agreement
open Profile

variable {caps caps' : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw raw' : Bytes} {d : Definition.Checked caps mode pin raw}
  {d' : Definition.Checked caps' mode pin raw'} {base base' : Lifecycle.Input}
  {v : Lifecycle.Checked d code base} {w : Lifecycle.Checked d' code base'}
  {x y : TallyLog.Input}

/-- The signed voting root commits to the preceding entries. Also compare
    the close entry itself, which is at the next index in the original log. -/
def throughVoting (v : Lifecycle.Checked d code base) : List Bytes :=
  (base.snapshot.rows.take (v.record.voting.position + 1)).map RollPrefix.Row.raw

/-- The checked lifecycle ends with the canvass close. -/
def throughCanvass (_v : Lifecycle.Checked d code base) : List Bytes :=
  base.snapshot.rows.map RollPrefix.Row.raw

theorem throughCanvass_eq (v : Lifecycle.Checked d code base) :
    throughCanvass v =
      (base.snapshot.rows.take (v.record.canvass.position + 1)).map RollPrefix.Row.raw := by
  rw [v.positioned.2.1, List.take_length]
  rfl

structure Matches (left : Tally.Checked v x) (right : Tally.Checked w y) : Prop where
  definition : raw = raw'
  votingEntries : throughVoting v = throughVoting w
  votingBody : v.record.voting.body = w.record.voting.body
  canvassEntries : throughCanvass v = throughCanvass w
  canvassBody : v.record.canvass.body = w.record.canvass.body
  tallyEntries : x.entries base = y.entries base'

/-- Shared conflict precedence for independently verified records. The
    acceptor constructs the caller's certificate from all four checks. -/
@[inline] def compareWith {P : Prop} (d v c t : Prop)
    [Decidable d] [Decidable v] [Decidable c] [Decidable t]
    (accept : d → v → c → t → P) : Check (PLift P) :=
  if definition : d then
    if voting : v then
      if canvass : c then
        if tally : t then .ok ⟨accept definition voting canvass tally⟩
        else .error "log.tally-conflict"
      else .error "log.canvass-conflict"
    else .error "log.voting-conflict"
  else .error "log.definition-conflict"

/-- Only the first failed boundary contributes a conflict code. -/
theorem compareWith_error_iff {P : Prop} (d v c t : Prop)
    [Decidable d] [Decidable v] [Decidable c] [Decidable t]
    (accept : d → v → c → t → P) (reason : String) :
    compareWith d v c t accept = .error reason ↔
      (¬ d ∧ reason = "log.definition-conflict") ∨
      (d ∧ ¬ v ∧ reason = "log.voting-conflict") ∨
      (d ∧ v ∧ ¬ c ∧ reason = "log.canvass-conflict") ∨
      (d ∧ v ∧ c ∧ ¬ t ∧ reason = "log.tally-conflict") := by
  unfold compareWith
  repeat' split
  all_goals simp_all only [Except.error.injEq, reduceCtorEq, eq_comm (a := reason),
    not_true_eq_false, not_false_eq_true, true_and, false_and, false_or, or_false]

/-- Stop at the earliest disagreement. Attached objects other than the two
    close bodies have already been bound by each replay. This comparison
    concerns their signed log entries, not the separate attachment bytes. -/
def verify (left : Tally.Checked v x) (right : Tally.Checked w y) :
    Check (PLift (Matches left right)) :=
  compareWith (raw = raw')
    (throughVoting v = throughVoting w ∧ v.record.voting.body = w.record.voting.body)
    (throughCanvass v = throughCanvass w ∧ v.record.canvass.body = w.record.canvass.body)
    (x.entries base = y.entries base') fun definition voting canvass tally =>
      ⟨definition, voting.1, voting.2, canvass.1, canvass.2, tally⟩

variable {left : Tally.Checked v x} {right : Tally.Checked w y}

/-- Success refers to the actual return value. The two calls can have
    different resource caps, definitions, lifecycle evidence and suffixes. -/
def Agrees (left : Tally.Checked v x) (right : Tally.Checked w y) : Prop :=
  ∃ proof, verify left right = .ok proof

/-- The comparison is complete as well as sound. No additional criterion,
    such as byte equality of the two witness notes, can cause refusal. -/
theorem agrees_iff (left : Tally.Checked v x) (right : Tally.Checked w y) :
    Agrees left right ↔ Matches left right := by
  constructor
  · rintro ⟨proof, _⟩
    exact proof.down
  · intro m
    refine ⟨⟨m⟩, ?_⟩
    unfold verify compareWith
    rw [dite_eq_left m.definition, dite_eq_left ⟨m.votingEntries, m.votingBody⟩,
      dite_eq_left ⟨m.canvassEntries, m.canvassBody⟩, dite_eq_left m.tallyEntries]

theorem Agrees.refl (left : Tally.Checked v x) : Agrees left left :=
  (agrees_iff _ _).mpr ⟨rfl, rfl, rfl, rfl, rfl, rfl⟩

theorem Agrees.symm (ok : Agrees left right) : Agrees right left := by
  have m := (agrees_iff _ _).mp ok
  exact (agrees_iff _ _).mpr ⟨m.definition.symm, m.votingEntries.symm, m.votingBody.symm,
    m.canvassEntries.symm, m.canvassBody.symm, m.tallyEntries.symm⟩

theorem Agrees.trans {caps'' : Definition.Caps} {raw'' : Bytes}
    {d'' : Definition.Checked caps'' mode pin raw''} {base'' : Lifecycle.Input}
    {u : Lifecycle.Checked d'' code base''} {z : TallyLog.Input} {third : Tally.Checked u z}
    (first : Agrees left right) (second : Agrees right third) : Agrees left third := by
  have a := (agrees_iff _ _).mp first
  have b := (agrees_iff _ _).mp second
  exact (agrees_iff _ _).mpr ⟨a.definition.trans b.definition,
    a.votingEntries.trans b.votingEntries, a.votingBody.trans b.votingBody,
    a.canvassEntries.trans b.canvassEntries, a.canvassBody.trans b.canvassBody,
    a.tallyEntries.trans b.tallyEntries⟩

/-- Both directions of the refusal rule. A conflict at a later boundary
    is reported only if every earlier comparison succeeded. -/
theorem verify_error_iff (left : Tally.Checked v x) (right : Tally.Checked w y) (reason : String) :
    verify left right = .error reason ↔
      let voting := throughVoting v = throughVoting w ∧ v.record.voting.body = w.record.voting.body
      let canvass := throughCanvass v = throughCanvass w ∧
        v.record.canvass.body = w.record.canvass.body
      (raw ≠ raw' ∧ reason = "log.definition-conflict") ∨
      (raw = raw' ∧ ¬ voting ∧ reason = "log.voting-conflict") ∨
      (raw = raw' ∧ voting ∧ ¬ canvass ∧ reason = "log.canvass-conflict") ∨
      (raw = raw' ∧ voting ∧ canvass ∧ x.entries base ≠ y.entries base' ∧
        reason = "log.tally-conflict") := by
  unfold verify
  exact compareWith_error_iff _ _ _ _ _ _

/-- Exchanging already verified views preserves the exact conflict code. -/
theorem verify_error_symm (left : Tally.Checked v x) (right : Tally.Checked w y) (reason : String) :
    verify left right = .error reason ↔ verify right left = .error reason := by
  rw [verify_error_iff, verify_error_iff]
  simp only [ne_eq, eq_comm]

private theorem decoded {e : LogEntry} {b : Bytes} {close : Close.Body}
    (ok : Close.bind 1 code e b = .ok close) :
    Close.codec.decode ⟨16, headerLimit⟩ b = .ok close := by
  unfold Close.bind at ok
  iterate 7
    split at ok
    · cases ok
  split at ok
  · cases ok
    assumption
  · cases ok

theorem sameBody {e f : LogEntry} {a b : Bytes} {c d : Close.Body}
    (left : Close.bind 1 code e a = .ok c) (right : Close.bind 1 code f b = .ok d)
    (eq : a = b) : c = d := by
  subst b
  exact Except.ok.inj ((decoded left).symm.trans (decoded right))

/-- The decoded signed objects agree, including fingerprints and signers.
    This follows by deterministic decoding, without a hash assumption. -/
theorem Matches.closes (m : Matches left right) :
    v.voting.body = w.voting.body ∧ v.canvass.body = w.canvass.body :=
  ⟨sameBody v.voting.bound w.voting.bound m.votingBody,
    sameBody v.canvass.bound w.canvass.bound m.canvassBody⟩

/-- Both witnessed trees have identical sizes and roots, even when
    their checkpoint notes have different signature lines. -/
theorem Matches.checkpoints (m : Matches left right) :
    let first := v.admitted.view.witnessed.log.checkpoint
    let second := w.admitted.view.witnessed.log.checkpoint
    let final := left.anchored.log.checkpoint
    let other := right.anchored.log.checkpoint
    first.size = second.size ∧ first.root = second.root ∧
      final.size = other.size ∧ final.root = other.root := by
  dsimp only
  have same := m.canvassEntries
  unfold throughCanvass at same
  rw [← v.admitted.view.witnessed.length, ← w.admitted.view.witnessed.length,
    ← v.admitted.view.witnessed.root, ← w.admitted.view.witnessed.root,
    ← left.anchored.size, ← right.anchored.size, ← left.anchored.root, ← right.anchored.root,
    same, m.tallyEntries]
  simpa using congrArg List.length same

end SafeVote.Format2.Agreement
