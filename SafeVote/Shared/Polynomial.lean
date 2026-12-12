import SafeVote.Profile.Interpolation

/-! Degree bounds for the two polynomial operations in the masked guardian check. -/
namespace SafeVote.Shared
open Lean.Grind SafeVote.Profile.Interpolation
variable {F : Type} [CommRing F]

/-- Coefficients are stored constant first. Terms beyond the shorter list
    use the coefficients of the longer polynomial. -/
private def add : List F → List F → List F
  | [], bs => bs
  | a :: as, [] => a :: as
  | a :: as, b :: bs => (a+b) :: add as bs

private theorem add_length (as bs : List F) : (add as bs).length = max as.length bs.length := by
  induction as generalizing bs with
  | nil => simp [add]
  | cons a as ih => cases bs <;> simp [add, ih]

private theorem add_value (as bs : List F) (x : F) :
    value (add as bs) x = value as x + value bs x := by
  induction as generalizing bs with
  | nil => simp only [add, value]; grind
  | cons a as ih => cases bs <;> simp only [add, value, ih] <;> grind

private theorem scale_value (c : F) (as : List F) (x : F) :
    value (as.map (c * ·)) x = c * value as x := by
  induction as with
  | nil => simp only [List.map_nil, value]; grind
  | cons a as ih => simp only [List.map_cons, value, ih]; grind

/-- Separate the two constant coefficients so the product's constant is
    explicit even when one polynomial has an arbitrary number of trailing zeroes. -/
private theorem product_tail (c d : F) (cs ds : List F) :
    ∃ es : List F, es.length ≤ cs.length + ds.length ∧
      ∀ x : F, value ((c*d) :: es) x = value (c::cs) x * value (d::ds) x := by
  induction cs generalizing c with
  | nil =>
    refine ⟨ds.map (c * ·), by simp, ?_⟩
    intro x
    simp only [value, scale_value]
    grind
  | cons a as ih =>
    obtain ⟨tail, size, eval⟩ := ih a
    refine ⟨add (ds.map (c * ·)) ((a*d) :: tail), ?_, ?_⟩
    · simp only [add_length, List.length_map, List.length_cons]; omega
    · intro x
      have h := eval x
      simp only [value] at h
      simp only [value, add_value, scale_value]
      grind

/-- The bit constraint doubles the degree bound and fixes its constant at c(c−1). -/
theorem bit_polynomial (c : F) (cs : List F) :
    ∃ ds : List F, ds.length ≤ 2 * cs.length ∧
      ∀ x : F, value ((c*(c-1)) :: ds) x = value (c::cs) x * (value (c::cs) x - 1) := by
  obtain ⟨ds, size, eval⟩ := product_tail c (c-1) cs cs
  refine ⟨ds, by omega, ?_⟩
  intro x
  rw [eval]
  simp only [value]
  grind

/-- Subtracting the mask preserves the larger of the two degree bounds. -/
theorem sub_polynomial (c d : F) (cs ds : List F) :
    ∃ es : List F, es.length ≤ max cs.length ds.length ∧
      ∀ x : F, value ((c-d)::es) x = value (c::cs) x - value (d::ds) x := by
  refine ⟨add cs (ds.map ((-1 : F) * ·)), by simp [add_length], ?_⟩
  intro x
  simp only [value, add_value, scale_value]
  grind

end SafeVote.Shared
