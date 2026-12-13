import SafeVote.Format2.OpenRanges

/-! Locate an authenticated opening report using its position in the final stage. -/
namespace SafeVote.Format2.OpenRanges

private theorem next_offset {α : Type} {xs : Array (Array α)} {i : Nat} {part : Array α}
    (found : xs[i]? = some part) :
    OpenPlaintext.offset Array.size xs.toList (i+1) =
      OpenPlaintext.offset Array.size xs.toList i + part.size := by
  have atList : xs.toList[i]? = some part := by simpa using found
  obtain ⟨bound, value⟩ := List.getElem?_eq_some_iff.mp atList
  simp [OpenPlaintext.offset, List.take_succ_eq_append_getElem bound, value]

private theorem Ranges.locate {a code root keys stage layout headers start ci reports bodies}
    (ranges : Ranges a code root keys stage layout headers ci start reports bodies)
    {k : Nat} {b : BallotsRow.Body}
    (absolute : start = OpenPlaintext.offset Array.size stage.chunks.toList ci)
    (found : bodies[k]? = some b) :
    ∃ row, RangeChecked a code root keys stage layout headers (ci+k)
      (OpenPlaintext.offset Array.size stage.chunks.toList (ci+k)) row b := by
  induction ranges generalizing k with
  | done _ => simp at found
  | cons atIndex checked _ ih =>
    cases k with
    | zero =>
      simp only [List.getElem?_cons_zero, Option.some.injEq] at found
      subst b
      exact ⟨_, by simpa [absolute] using checked⟩
    | succ k =>
      have next := ih (k := k) (absolute ▸ (next_offset atIndex).symm) (by simpa using found)
      simpa [Nat.add_assoc, Nat.add_comm 1] using next

/-- Every returned report was checked at the sum of the lengths of its actual
    preceding final-stage chunks, under this verified set of guardian headers. -/
theorem Verified.range_at {a code root keys stage layout openings reports}
    (v : Verified a code root keys stage layout openings reports)
    {k : Nat} {b : BallotsRow.Body} (atBody : v.bodies[k]? = some b) :
    ∃ row, RangeChecked a code root keys stage layout v.headers k
      (OpenPlaintext.offset Array.size stage.chunks.toList k) row b := by
  simpa using v.checked.locate (k := k) (b := b) (by rfl) (by simpa using atBody)

end SafeVote.Format2.OpenRanges
