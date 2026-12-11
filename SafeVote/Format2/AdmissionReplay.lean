import SafeVote.Format2.Submission

/-! # Computation witnesses for admission replay

A trace describes the authenticated account transitions. Reusing a scan in
a later verification also needs the exact result of the executable scan,
including every receipt in order. These lemmas do not authorize an append.
-/

namespace SafeVote.Format2.AdmissionReport
open Profile

variable {mode : Definition.Mode} {pin code : Digest} {x : AdmissionWire.Input}
  {closed : Bool} {v : Checked mode pin code x closed}

/-- The executable facts needed in addition to the row replay and index
    construction already carried by `Checked`. In particular, `scanned`
    identifies the exact output table and ordered list of receipts. -/
structure Computed (v : Checked mode pin code x closed) : Prop where
  bounded : (x.roll.length ≤ 64 && x.rules.entries.length ≤ 256 && x.ballots.length ≤ 256) = true
  audited : Roll.audit v.timeline.start.checked.election.units (ContestProof.digest x.rules.head)
    x.rules.head (x.roll.map Prod.fst) = .ok v.roster
  first : v.timeline.start.checked.election.styles.head? = some v.seed
  roles : let c := v.timeline.start.checked.config
              ⟨ContestProof.digest x.rules.head, v.timeline.ceremony.digest,
                v.timeline.ceremony.keys, v.timeline.ceremony.entries, code⟩ v.seed
          RollPrefix.rolesOK (c.context x.rules.entries.length 1) c.trust c.rowKeys = true
  authenticated : RollAmendment.verifyAll 1 code
    v.timeline.start.checked.election.authorities.rowKeys v.timeline.projected =
      .ok ⟨v.changes, v.signed⟩
  scanned : AmendedScan.scan v.timeline v.index.table x.rules.entries x.ballots v.changes =
    .ok ⟨(v.final, v.receipts), v.trace⟩

theorem verify_computed (ok : verify mode pin code x closed = .ok v) : Computed v := by
  unfold verify at ok
  obtain ⟨_, bounded, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · cases ok
  obtain ⟨_, audited, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · rename_i styles
    obtain ⟨_, roles, ok⟩ := Profile.Checked.bind_ok.mp ok
    split at ok
    · cases ok
    obtain ⟨_, verified, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, scanned, ok⟩ := Profile.Checked.bind_ok.mp ok
    cases Profile.Checked.pure_ok.mp ok
    refine ⟨Profile.Checked.require_ok.mp bounded, audited, ?_,
      Profile.Checked.require_ok.mp roles, verified, scanned⟩
    dsimp only
    rw [styles]
    rfl
  · cases ok

/-- Reconstruct the exact result of the independent verifier. In particular,
    the required computation equalities suffice even when proved by reusing
    work done on a shorter history. -/
theorem Computed.verify_eq (h : Computed v) : verify mode pin code x closed = .ok v := by
  unfold verify
  refine Profile.Checked.bind_ok.mpr ⟨(), Profile.Checked.require_ok.mpr h.bounded, ?_⟩
  split
  · rename_i _ failed
    cases v.replayed.symm.trans failed
  rename_i r replayed
  have same := Except.ok.inj (v.replayed.symm.trans replayed)
  subst r
  refine Profile.Checked.bind_ok.mpr ⟨_, h.audited, ?_⟩
  split
  · rename_i seed _ styles
    have same := h.first
    rw [styles] at same
    cases Option.some.inj same
    refine Profile.Checked.bind_ok.mpr ⟨(), Profile.Checked.require_ok.mpr h.roles, ?_⟩
    split
    · rename_i _ failed
      cases v.built.symm.trans failed
    rename_i index built
    have same := Except.ok.inj (v.built.symm.trans built)
    subst index
    refine Profile.Checked.bind_ok.mpr ⟨_, h.authenticated, ?_⟩
    exact Profile.Checked.bind_ok.mpr ⟨_, h.scanned, rfl⟩
  · rename_i styles
    obtain ⟨tail, eq⟩ := List.head?_eq_some_iff.mp h.first
    exact False.elim (styles _ tail eq)

end SafeVote.Format2.AdmissionReport

namespace SafeVote.Format2.Submission
open Profile

variable {pin code : Digest} {x : AdmissionWire.Input} {s : SubmissionWire.Input}
  {v : AdmissionReport.Checked .test pin code x false} {c : Candidate v s}

/-- The submitted ballot produces precisely this update when the scanner
    encounters the same account table, current definition and amendment IDs. -/
theorem validate_update (ok : validate v s = .ok c) :
    AmendedAccount.ballot v.final v.timeline.view.current.checked.election
      v.timeline.view.ids s.decoded s.body c.header c.update.checked.1 = .ok c.update := by
  unfold validate at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · cases ok
  obtain ⟨_, updated, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · cases ok
  cases Profile.Checked.pure_ok.mp ok
  exact updated

/-- On a previously verified history without roll changes the candidate
    gives the exact result of scanning one more ballot. Previous definition
    amendments may be present. The new timeline must be checked separately
    and its unchanged rules established before using this equality. -/
theorem validate_scan_append {later : DefinitionTimeline.Result .test}
    (verified : AdmissionReport.verify .test pin code x = .ok v)
    (unchanged : v.changes = []) (same : AmendedScan.SameRules v.timeline later)
    (accepted : validate v s = .ok c) :
    ∃ trace, AmendedScan.scan later v.index.table (x.rules.entries ++ [s.entry])
        (x.ballots ++ [s.body]) [] =
      .ok ⟨(c.update.table, v.receipts ++
        [⟨x.rules.entries.length, s.decoded.id, c.header, c.retained⟩]), trace⟩ := by
  have scanned : ∃ trace, AmendedScan.scan v.timeline v.index.table x.rules.entries
      x.ballots v.changes = .ok ⟨(v.final, v.receipts), trace⟩ :=
    ⟨v.trace, (AdmissionReport.verify_computed verified).scanned⟩
  rw [unchanged] at scanned
  obtain ⟨_, prior⟩ := scanned
  exact AmendedScan.scan_append_ballot same prior s.parsed
    (DefinitionTimeline.verifyRows_current v.replayed).1 (validate_update accepted) c.selected

/-- A verified single-row extension moves the replacement cutoff forward
    by one. The admission limit keeps the new cutoff representable. -/
theorem append_cutoff {later : DefinitionTimeline.Result .test} {rules : DefinitionWire.Input}
    {row : RollPrefix.Row} (verified : AdmissionReport.verify .test pin code x = .ok v)
    (replayed : DefinitionTimeline.verifyRows .test pin code rules (x.rows ++ [row]) false =
      .ok later) :
    v.timeline.checkpoint.checkpoint.size ≤ later.checkpoint.checkpoint.size ∧
      later.checkpoint.checkpoint.size < 2^64 := by
  have prior := DefinitionTimeline.verifyRows_pins v.replayed
  have after := (DefinitionTimeline.verifyRows_pins replayed).length
  have rows := congrArg List.length prior.entries
  have bound := (AdmissionReport.verify_computed verified).bounded
  rw [List.length_map] at rows
  rw [List.length_append, List.length_singleton] at after
  simp only [Bool.and_eq_true, decide_eq_true_eq] at bound
  rw [← prior.length, ← after, rows]
  omega

/-- Rescanning an appended ballot preserves all earlier replacements and
    receipts. The new timeline and its cutoff must be verified separately. -/
theorem validate_scan_append_with_replacements {later : DefinitionTimeline.Result .test}
    (verified : AdmissionReport.verify .test pin code x = .ok v)
    (grows : v.timeline.checkpoint.checkpoint.size ≤ later.checkpoint.checkpoint.size ∧
      later.checkpoint.checkpoint.size < 2^64)
    (same : AmendedScan.SameRules v.timeline later)
    (accepted : validate v s = .ok c) :
    ∃ trace, AmendedScan.scan later v.index.table (x.rules.entries ++ [s.entry])
        (x.ballots ++ [s.body]) v.changes =
      .ok ⟨(c.update.table, v.receipts ++
        [⟨x.rules.entries.length, s.decoded.id, c.header, c.retained⟩]), trace⟩ :=
  AmendedScan.scan_append_ballot_with_replacements same (fun _ => grows)
    (AdmissionReport.verify_computed verified).scanned s.parsed
    (DefinitionTimeline.verifyRows_current v.replayed).1 (validate_update accepted) c.selected

end SafeVote.Format2.Submission
