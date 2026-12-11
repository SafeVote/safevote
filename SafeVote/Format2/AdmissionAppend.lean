import SafeVote.Format2.AdmissionReplay

/-! # Reuse a checked admission scan after one witnessed ballot append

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

/-- Recheck the dimensions of the extended packet. A miss leaves the
    caller free to run the ordinary verifier for its precise diagnostics. -/
def reuse (v : AdmissionReport.Checked .test pin code x false)
    (s : SubmissionWire.Input) (c : Submission.Candidate v s) (note : Bytes)
    (later : DefinitionTimeline.Result .test)
    (h : AdmissionReport.verify .test pin code x false = .ok v)
    (hcan : Submission.validate v s = .ok c)
    (unchanged : v.changes = [])
    (replayed : DefinitionTimeline.verifyRows .test pin code
      (next x s note).rules (next x s note).rows false = .ok later)
    (same : AmendedScan.SameRules v.timeline later)
    (ceremony : later.ceremony = v.timeline.ceremony)
    (projected : later.projected = v.timeline.projected) :
    Option { w : AdmissionReport.Checked .test pin code (next x s note) false //
      AdmissionReport.verify .test pin code (next x s note) false = .ok w } :=
  let y := next x s note
  if bounded : (x.roll.length ≤ 64 && x.rules.entries.length + 1 ≤ 256 &&
      x.ballots.length + 1 ≤ 256) = true then
    -- Keep the dependent indices definitionally equal, retaining the
    -- independently verified header list and new checkpoint.
    let t := { later with
      start := v.timeline.start
      ceremony := v.timeline.ceremony
      projected := v.timeline.projected }
    have eq : t = later := by
      dsimp only [t]
      rw [← same.start, ← ceremony, ← projected]
    let receipts := v.receipts ++ [⟨x.rules.entries.length, s.decoded.id, c.header, c.retained⟩]
    have scan : ∃ trace, AmendedScan.scan t v.index.table y.rules.entries y.ballots v.changes =
        .ok ⟨(c.update.table, receipts), trace⟩ := by
      rw [unchanged]
      exact Submission.validate_scan_append h unchanged (show AmendedScan.SameRules v.timeline t
        from eq.symm ▸ same) hcan
    let w : AdmissionReport.Checked .test pin code y false :=
      { timeline := t
        replayed := replayed.trans (congrArg Except.ok eq.symm)
        roster := v.roster
        seed := v.seed
        index := v.index
        built := v.built
        changes := v.changes
        signed := v.signed
        final := c.update.table
        receipts
        trace := by obtain ⟨trace, _⟩ := scan; exact trace }
    some ⟨w, by
      have prior := AdmissionReport.verify_computed h
      apply AdmissionReport.Computed.verify_eq
      -- rolesOK only reads the policy and key material. It ignores the
      -- changed entry count in the context.
      have size : (y.roll.length ≤ 64 && y.rules.entries.length ≤ 256 &&
          y.ballots.length ≤ 256) = true := by
        simpa only [y, next, List.length_append, List.length_singleton] using bounded
      refine ⟨size, prior.audited, prior.first, prior.roles, prior.authenticated, ?_⟩
      obtain ⟨_, ok⟩ := scan
      exact ok⟩
  else none

end SafeVote.Format2.AdmissionAppend
