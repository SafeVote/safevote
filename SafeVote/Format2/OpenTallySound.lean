import SafeVote.Format2.OpenAlignment
import SafeVote.Format2.OpenTally
import SafeVote.Format2.MixInputSource
import SafeVote.Format2.OpenPlaintextSound
import SafeVote.Format2.ShuffleStages

/-! # Ballots contributing to the witnessed integer open tally

Follow a derived unit by position through its signed attachments and counted
evidence. The two cryptographic premises refer to the stages and guardian
factors selected by these checks. -/
namespace SafeVote.Format2.OpenTally

open Profile WitnessedReports ShuffleOpening

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base} {x : Input}

private theorem indexed {ps us es} (all : Units v ps us es) {i : Nat} {p : MixInput.Prepared}
    (found : ps[i]? = some p) :
    ∃ u, us[i]? = some u ∧ ∃ o : Opened v p u, es[i]? = some o.evidence := by
  induction all generalizing i with
  | nil => simp at found
  | cons head _ ih =>
    cases i with
    | zero =>
      simp only [List.getElem?_cons_zero,Option.some.injEq] at found
      subst p
      exact ⟨_,rfl,head,rfl⟩
    | succ j => exact ih (i := j) found

theorem Checked.atUnit (ok : Checked v x) {i : Nat} {p : MixInput.Prepared}
    (found : ok.plan[i]? = some p) :
    ∃ u, x.units[i]? = some u ∧ ∃ o : Opened v p u, ok.evidence[i]? = some o.evidence :=
  indexed ok.opened found

/-- Each batch preserves the participating counted occurrences, with its
    prepared trackers and ciphertexts attached to the same source rows. -/
theorem Checked.sources (ok : Checked v x) :
    ∃ batches : List (List MixInput.Prepared), ok.plan = batches.flatten ∧
      ∀ i : Nat, Option.Rel (MixInput.GroupSource v)
        (MixInput.groups (MixInput.openContests d))[i]? batches[i]? :=
  MixInput.derive_source ok.derived

private theorem sameRows {rel : α → β → Prop} {enc : α → γ → Prop} (read : β → γ)
    (one : ∀ a b c, rel a b → enc a c → read b = c) {as bs cs}
    (matched : Aligned rel as bs) (encrypted : Aligned enc as cs) :
    bs.map read = cs := by
  induction matched generalizing cs with
  | nil => cases encrypted; rfl
  | cons pair _ ih =>
    cases encrypted with
    | cons opened tail => rw [List.map_cons, one _ _ _ pair opened, ih tail]

variable {p : MixInput.Prepared} {u : UnitInput}

/-- Read whole ballots in signed chunk order, keeping every mark in its
    contest and column. -/
def Opened.values (o : Opened v p u) : List (List Nat) :=
  (o.mixed.ballots.toList.flatMap fun b => b.ballots.val).map fun b =>
    (OpenPlaintext.rowMarks b).map UInt64.toNat

/-- Soundness of precisely these shuffle statements and of the factors
    used to check each signed row. -/
structure Opened.Honest (o : Opened v p u) : Prop where
  stages : ShuffleStages.Truth (scope v p.id) 0 (MixRow.firstInput code p.id p.trackers)
    p.initial o.mixed.stages.toList
  shares : ∀ {k r b}, ∀ e : OpenPlaintext.RowAt code v.canvass.body.root v.admitted.result.keys
    o.mixed.final.output (layout p) o.mixed.tables k r b, e.Truthful

/-- Each counted row of the prepared matrix contributes once to the
    signed plaintext. Repeated rows retain their multiplicity. -/
theorem Opened.contributions (o : Opened v p u) (honest : o.Honest)
    {marks : List (List Nat)}
    (initial : EncryptedRows v.admitted.result.keys.joint p.initial marks) :
    marks.Perm o.values := by
  have chain := ShuffleStages.of_links o.mixed.shuffled.links o.mixed.last honest.stages
  obtain ⟨last,perm,enc⟩ := stages_preserve v.admitted.result.keys.member chain initial
  have plain : ∀ c ∈ layout p, c.text = none := by
    intro c hc
    obtain ⟨_,_,rfl⟩ := List.mem_map.mp hc
    rfl
  have aligned := OpenAlignment.checkBodies_aligned o.checked
  have eq : o.values = last := by
    apply sameRows (fun b => (OpenPlaintext.rowMarks b).map UInt64.toNat) _ aligned enc
    intro cells b values matchRow encrypted
    obtain ⟨_,_,e,rfl⟩ := matchRow
    exact e.honest_values plain encrypted (Ceremony.replayed_keys v.admitted.replayed)
      o.checked (honest.shares e)
  exact eq.symm ▸ perm

end SafeVote.Format2.OpenTally
