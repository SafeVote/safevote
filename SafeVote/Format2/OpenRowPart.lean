import SafeVote.Format2.OpenBlockPosition
import SafeVote.Format2.OpenPartSource
import SafeVote.Format2.OpenBallotValue

namespace SafeVote.Format2.OpenDecrypt

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base}

/-- A contest column in an initial mix row decrypts to its contribution to the
sum tally. An absent contest in a merged unit contributes the group identity. -/
theorem row_part {chosen : List (MixInput.Selection v)} {merged b cells i s}
    (valid : ∀ t ∈ chosen, t.contest ∈ d.election.contests)
    (ok : MixInput.row chosen merged b = .ok cells) (atI : chosen[i]? = some s)
    (x j : Nat) (hj : j < s.shape.columns) :
    rowValue x (OpenPlaintext.offset OpenPlaintext.Contest.width (mixLayout chosen) i + j) cells =
      ballotValue x j s.shape s.parts b.ref := by
  obtain ⟨block, source, position⟩ :=
    row_block_at (fun t ht => parsed_width d (valid t ht)) ok atI
  calc
    _ = rowValue x j block := by simp only [rowValue, position j hj]
    _ = _ := by
      obtain ⟨c, inside, _, same, value⟩ | ⟨absent, value⟩ := block_part source x j hj
      · rw [← same]
        exact value.trans (ballot_present (shape := s.shape) s.collected inside x j).symm
      · exact value.trans (ballot_absent (shape := s.shape) s.collected absent x j).symm

end SafeVote.Format2.OpenDecrypt
