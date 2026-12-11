import SafeVote.Format2.AdmissionReplay

/-! # Reuse a checked admission scan after a witnessed ballot or credential change

The new timeline must already have passed its own verification. The old
account index, the candidate update and the extended receipt list supply
the remaining computational evidence for the very same full verifier. -/
namespace SafeVote.Format2.AdmissionAppend
open Profile

def next (x : AdmissionWire.Input) (s : SubmissionWire.Input) (note : Bytes) :
    AdmissionWire.Input :=
  { x with
    rules := { x.rules with note, entries := x.rules.entries ++ [s.entry] }
    rows := x.rows ++ [⟨s.entry, none⟩]
    ballots := x.ballots ++ [s.body] }

variable {pin code : Digest} {x : AdmissionWire.Input}

/-- Keep the ordinary verifier's bounds and refusal order. These are the
    first two checks even when replay of the account scan can be reused. -/
def fits (y : AdmissionWire.Input) : Bool :=
  y.roll.length ≤ 64 && y.rules.entries.length ≤ 256 && y.ballots.length ≤ 256

theorem over_limit {y : AdmissionWire.Input} (large : ¬ fits y = true) :
    AdmissionReport.verify .test pin code y false = .error "limits.exceeded" := by
  unfold fits at large
  unfold AdmissionReport.verify
  rw [require, ite_eq_right large]
  rfl

theorem rows_error {y : AdmissionWire.Input} {e : String} (bounded : fits y = true)
    (failed : DefinitionTimeline.verifyRows .test pin code y.rules y.rows false = .error e) :
    AdmissionReport.verify .test pin code y false = .error e := by
  unfold fits at bounded
  unfold AdmissionReport.verify
  rw [require, ite_eq_left bounded]
  simp only [Bind.bind, Except.bind]
  split
  · rename_i _ refused
    rw [Except.error.inj (refused.symm.trans failed)]
    rfl
  · rename_i _ passed
    cases passed.symm.trans failed

/-- Both kinds of append keep the same roster, account index and
    election context. The new header list and checkpoint come from the
    separately verified timeline. All indices below are proof inputs. -/
def assemble (v : AdmissionReport.Checked .test pin code x false)
    {note entries rows ballots}
    (later : DefinitionTimeline.Result .test)
    (changes : List Roll.Change) (final : v.Table) (receipts : List AmendedScan.Receipt)
    (h : AdmissionReport.verify .test pin code x false = .ok v)
    (bounded : fits { x with rules := { x.rules with note, entries }, rows, ballots } = true)
    (replayed : DefinitionTimeline.verifyRows .test pin code
      { x.rules with note, entries } rows false = .ok later)
    (start : later.start = v.timeline.start)
    (ceremony : later.ceremony = v.timeline.ceremony)
    (authenticated : ∃ signed, RollAmendment.verifyAll 1 code
      v.timeline.start.checked.election.authorities.rowKeys later.projected = .ok ⟨changes, signed⟩)
    (scan : ∃ trace, AmendedScan.scan later v.index.table entries ballots changes =
      .ok ⟨(final, receipts), trace⟩) :
    { w : AdmissionReport.Checked .test pin code
        { x with rules := { x.rules with note, entries }, rows, ballots } false //
      AdmissionReport.verify .test pin code
        { x with rules := { x.rules with note, entries }, rows, ballots } false = .ok w } :=
  let t := { later with start := v.timeline.start, ceremony := v.timeline.ceremony }
  have eq : t = later := by
    dsimp only [t]
    rw [← start, ← ceremony]
  have scanned : ∃ trace, AmendedScan.scan t v.index.table entries ballots changes =
      .ok ⟨(final, receipts), trace⟩ := eq.symm ▸ scan
  let w : AdmissionReport.Checked .test pin code
      { x with rules := { x.rules with note, entries }, rows, ballots } false :=
    { timeline := t
      replayed := replayed.trans (congrArg Except.ok eq.symm)
      roster := v.roster
      seed := v.seed
      index := v.index
      built := v.built
      changes
      signed := by obtain ⟨signed, _⟩ := authenticated; exact signed
      final
      receipts
      trace := by obtain ⟨trace, _⟩ := scanned; exact trace }
  ⟨w, by
    have prior := AdmissionReport.verify_computed h
    apply AdmissionReport.Computed.verify_eq
    -- rolesOK reads only the policy and keys, independent of entry count.
    refine ⟨bounded, prior.audited, prior.first, prior.roles, ?_, ?_⟩
    · obtain ⟨_, ok⟩ := authenticated
      exact ok
    · obtain ⟨_, ok⟩ := scanned
      exact ok⟩

/-- Once the packet fits and the new timeline is verified, the account
    replay is determined by the verified prefix and candidate. -/
def reuse (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (c : Submission.Candidate v s) (note : Bytes)
    (later : DefinitionTimeline.Result .test)
    (h : AdmissionReport.verify .test pin code x false = .ok v)
    (hcan : Submission.validate v s = .ok c)
    (bounded : fits (next x s note) = true)
    (replayed : DefinitionTimeline.verifyRows .test pin code
      (next x s note).rules (next x s note).rows false = .ok later)
    (same : AmendedScan.SameRules v.timeline later)
    (ceremony : later.ceremony = v.timeline.ceremony)
    (projected : later.projected = v.timeline.projected) :
    { w : AdmissionReport.Checked .test pin code (next x s note) false //
      AdmissionReport.verify .test pin code (next x s note) false = .ok w } :=
  let receipts := v.receipts ++ [⟨x.rules.entries.length, s.decoded.id, c.header, c.retained⟩]
  assemble v later v.changes c.update.table receipts h bounded replayed same.start ceremony
    (by rw [projected]; exact ⟨_, (AdmissionReport.verify_computed h).authenticated⟩)
    (Submission.validate_scan_append_with_replacements h
      (Submission.append_cutoff (later := later) h replayed) same hcan)

end SafeVote.Format2.AdmissionAppend
