import SafeVote.Format2.Pending

/-! # Receipt checks reserve a row for the candidate

The wire limit on the saved size is not the successful verification limit.
These implications use the actual verifier, not just a value of its result
type. The projection guard itself is erased from that type. -/
namespace SafeVote.Format2.Pending
open Profile

variable {pin code : Digest} {x : AdmissionWire.Input} {s : Saved}

/-- Only the prefix before the saved position is projected, even when the
    witness covers later entries. Include the current note and the saved body. -/
noncomputable def projection (x : AdmissionWire.Input) (s : Saved) : Audit.Input :=
  ⟨x.rows.take s.position ++ [⟨s.ballot.entry, none⟩],
    x.rules.ceremony, x.rules.note, x.rules.lock, x.rules.head, x.roll,
    x.ballots.take (bodyIndex x s.position) ++ [s.ballot.body]⟩

private theorem row_limit {a : Audit.Input} (ok : Audit.fits a = true) :
    a.rows.length ≤ 256 := by
  by_cases cap : a.rows.length ≤ 256
  · exact cap
  · have full : min 257 a.rows.length = 257 := Nat.min_eq_left (by omega)
    simp [Audit.fits, full] at ok

private theorem position_limit (v : AdmissionReport.Checked .test pin code x)
    (covered : s.position ≤ x.rules.entries.length)
    (fits : Audit.fits (projection x s) = true) : s.position ≤ 255 := by
  have length := row_limit fits
  rw [← (DefinitionTimeline.verifyRows_pins v.replayed).entries, List.length_map] at covered
  simpa [projection, List.length_take, Nat.min_eq_left covered] using length

/-- No path, including reuse of a previously verified exact occurrence,
    can bypass the projected audit limits. -/
theorem verify_limits {r : Checked pin code x s} (ok : verify pin code x s = .ok r) :
    Audit.fits (projection x s) = true ∧ s.position ≤ 255 := by
  unfold verify at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  dsimp only at ok
  split at ok
  · split at ok
    · obtain ⟨_, fits, _⟩ := Profile.Checked.bind_ok.mp ok
      have allowed : Audit.fits (projection x s) = true := Profile.Checked.require_ok.mp fits
      exact ⟨allowed, position_limit r.audit r.covered allowed⟩
    · cases ok
  · cases ok

/-- Pin down the refusal once the history, saved head and tracker have
    passed. Neither the exact-match test nor the fallback can run first. -/
theorem verify_over_limit {v : AdmissionReport.Checked .test pin code x}
    (audit : AdmissionReport.verify .test pin code x = .ok v)
    (locked : v.timeline.ceremony.entries.length < s.position)
    (covered : s.position ≤ x.rules.entries.length)
    (rooted : Log.mth (x.rules.entries.take s.position) = s.root.val)
    (tracker : s.ballot.decoded.id = s.tracker)
    (over : 256 ≤ s.position ∨ Audit.fits (projection x s) = false) :
    verify pin code x s = .error "limits.exceeded" := by
  have fail : Audit.fits (projection x s) = false := by
    rcases over with large | rejected
    · cases fits : Audit.fits (projection x s) with
      | false => rfl
      | true => have := position_limit v covered fits; omega
    · exact rejected
  unfold verify
  rw [audit]
  dsimp only [Bind.bind, Except.bind]
  rw [dite_eq_left ⟨locked, covered, rooted⟩, dite_eq_left tracker]
  unfold projection at fail
  rw [fail]
  rfl

end SafeVote.Format2.Pending
