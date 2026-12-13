import SafeVote.Format2.OpenInputValue
import SafeVote.Format2.OpenFinalProduct
import SafeVote.Format2.OpenStageProduct
import SafeVote.Format2.ShuffleStages

/-! From the signed rows back to the initial shuffle inputs. Only the
shuffles and factors on the actual checked units need to be sound. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile Cbor OpenColumnProduct OpenTally WitnessedReports

variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
    {v : Lifecycle.Checked d code base} {x : Nat}

def TrueStages {p u} (o : Opened v p u) : Prop :=
  ShuffleStages.Truth (scope v p.id) 0 (MixRow.firstInput code p.id p.trackers)
    p.initial o.mixed.stages.toList

theorem unit_product {p u target width j chunks} (o : Opened v p u)
    (joint : v.admitted.result.keys.joint = power g x)
    (stages : TrueStages o) (masks : Masks x o.evidence)
    (trace : UnitAt target width j o.evidence chunks) :
    product (product OpenCellProduct.unmasked) chunks = inputValue x target j p := by
  unfold UnitAt at trace
  unfold inputValue
  rw [position_eq target o]
  cases pick : OpenAgreement.selected target o.evidence.opened with
  | none =>
    simp only [pick] at trace
    subst chunks
    rfl
  | some c =>
    simp only [pick] at trace
    obtain ⟨_,_,bodies,linked⟩ := trace
    rw [bodies] at linked
    rw [final_rows linked masks]
    exact stages_product joint (ShuffleStages.of_links o.mixed.shuffled.links o.mixed.last stages) _

/-- Restrict the premises to a common position in the plan, supplied
attachments and evidence. Neither reported totals nor comparison results
occur in these premises. -/
def SoundUnits (v : Lifecycle.Checked d code base) (x : Nat)
    (plan : List MixInput.Prepared) (supplied : List UnitInput) (units : List (Evidence v)) : Prop :=
  ∀ (i : Nat) {p u} (o : Opened v p u), plan[i]? = some p → supplied[i]? = some u →
    units[i]? = some o.evidence → TrueStages o ∧ Masks x o.evidence

theorem units_product {plan supplied units target width j cells start}
    (opened : Units v plan supplied units) (joint : v.admitted.result.keys.joint = power g x)
    (sound : SoundUnits v x plan supplied units)
    (trace : AtEach (fun _ => UnitAt target width j) start units cells) :
    finalProduct cells = product (inputValue x target j) plan := by
  induction opened generalizing cells start with
  | nil => cases trace; rfl
  | cons o _ ih =>
    cases trace with
    | cons head tail =>
      obtain ⟨stages,masks⟩ := sound 0 o rfl rfl rfl
      change mul (product (product OpenCellProduct.unmasked) _) (finalProduct _) =
        mul (inputValue _ _ _ _) (product _ _)
      rw [unit_product o joint stages masks head, ih (fun i _ _ a => sound (i+1) a) tail]

end SafeVote.Format2.OpenDecrypt
