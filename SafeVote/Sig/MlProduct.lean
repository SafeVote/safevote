import SafeVote.Sig.MlDsa

/-! FIPS 204 Algorithms 44–48 act coordinate by coordinate in the NTT
domain. The matrix specification sums the natural products before reduction. -/
namespace SafeVote.Sig.MlSpec
open MlDsa (Poly q)

private theorem modulus_pos : 0 < q := by decide

private def coordinates (f : Nat → Nat) : Poly := Array.ofFn fun i : Fin 256 => f i

def scalarProduct (c : Poly) (v : Array Poly) : Array Poly :=
  v.map fun b => coordinates fun i => c[i]! * b[i]! % q

private def dotProduct (row v : Array Poly) (i : Nat) : Nat :=
  ((List.range v.size).map (fun j => row[j]![i]! * v[j]![i]!)).sum % q

def matrixProduct (M : Array (Array Poly)) (v : Array Poly) : Array Poly :=
  M.map fun row => coordinates (dotProduct row v)

def subtract (a b : Poly) : Poly :=
  coordinates fun i => (((a[i]! : Int) - (b[i]! : Int)) % (q : Int)).toNat

private theorem coordinates_eq (f : Nat → Nat) :
    (Array.range 256).map f = coordinates f := by
  apply Array.ext <;> simp [coordinates]

theorem scalarProduct_eq (c : Poly) (v : Array Poly) :
    MlDsa.ScalarVectorNTT c v = scalarProduct c v := by
  unfold MlDsa.ScalarVectorNTT scalarProduct
  apply congrArg (fun f => v.map f)
  funext b
  exact coordinates_eq _

private theorem sub_mod (a b : Nat) (h : b < q) :
    (a + q - b) % q = (((a : Int) - (b : Int)) % (q : Int)).toNat := by
  have enough : b ≤ a + q := by omega
  have shifted : ((a : Int) - (b : Int)) % (q : Int) = ((a + q - b : Nat) : Int) % (q : Int) := by
    rw [Int.ofNat_sub enough, Int.natCast_add]
    rw [show (a : Int) + (q : Int) - (b : Int) = ((a : Int) - b) + q by omega,
      Int.add_emod_right]
  rw [shifted, ← Int.natCast_emod, Int.toNat_natCast]

theorem subtract_eq (a b : Poly) (hb : ∀ i < 256, b[i]! < q) :
    MlDsa.SubtractNTT a b = subtract a b := by
  apply Array.ext
  · simp [MlDsa.SubtractNTT,subtract,coordinates]
  · intro i h _
    have hi : i < 256 := by simpa [MlDsa.SubtractNTT] using h
    simp only [MlDsa.SubtractNTT, subtract, coordinates, Array.getElem_map, Array.getElem_range,
      Array.getElem_ofFn]
    exact sub_mod _ _ (hb i hi)

theorem subtract_size (a b : Poly) : (MlDsa.SubtractNTT a b).size = 256 := by
  simp [MlDsa.SubtractNTT]

theorem subtract_lt (a b : Poly) {i : Nat} (hi : i < 256) : (MlDsa.SubtractNTT a b)[i]! < q := by
  rw [getElem!_pos _ i (by simpa [subtract_size] using hi)]
  simp only [MlDsa.SubtractNTT, Array.getElem_map, Array.getElem_range]
  exact Nat.mod_lt _ modulus_pos

private def update (row v : Array Poly) (acc : Poly) (j : Nat) : Poly :=
  MlDsa.addProductNTT acc row[j]! v[j]!

private theorem update_size (row v : Array Poly) (acc : Poly) (j : Nat) :
    (update row v acc j).size = 256 := by
  simp [update, MlDsa.addProductNTT,MlDsa.AddNTT]

private theorem update_coeff (row v : Array Poly) (acc : Poly) (i j : Nat) (hi : i < 256) :
    (update row v acc j)[i]! = (acc[i]! + row[j]![i]! * v[j]![i]!) % q := by
  rw [getElem!_pos _ i (by simpa [update_size] using hi)]
  simp only [update, MlDsa.addProductNTT,MlDsa.AddNTT,Array.getElem_map,Array.getElem_range,
    MlDsa.MultiplyNTT]
  rw [getElem!_pos (Array.map _ (Array.range 256)) i (by simpa using hi)]
  simp

private theorem fold_size (row v : Array Poly) (js : List Nat) (acc : Poly) (h : acc.size = 256) :
    (js.foldl (update row v) acc).size = 256 := by
  induction js generalizing acc with
  | nil => exact h
  | cons j js ih => exact ih _ (update_size ..)

private theorem fold_coeff (row v : Array Poly) (js : List Nat) (acc : Poly) {i : Nat}
    (hi : i < 256) (ha : acc[i]! < q) :
    (js.foldl (update row v) acc)[i]! =
      (acc[i]! + (js.map (fun j => row[j]![i]! * v[j]![i]!)).sum) % q := by
  induction js generalizing acc with
  | nil => simp [Nat.mod_eq_of_lt ha]
  | cons j js ih =>
    simp only [List.foldl_cons, List.map_cons, List.sum_cons]
    rw [ih _ (by rw [update_coeff _ _ _ _ _ hi]; exact Nat.mod_lt _ modulus_pos),
      update_coeff _ _ _ _ _ hi, Nat.mod_add_mod, Nat.add_assoc]

theorem matrixProduct_eq (M : Array (Array Poly)) (v : Array Poly) :
    MlDsa.MatrixVectorNTT M v = matrixProduct M v := by
  unfold MlDsa.MatrixVectorNTT matrixProduct
  apply congrArg (fun f => M.map f)
  funext row
  let zero : Poly := Array.replicate 256 0
  have loop : forIn (m := Id) [0:v.size] zero
      (fun j w => pure (.yield (update row v w j))) =
      (List.range v.size).foldl (update row v) zero := by
    simp [Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size, List.range_eq_range']
    rfl
  change forIn (m := Id) [0:v.size] zero (fun j w => pure (.yield (update row v w j))) = _
  rw [loop]
  apply Array.ext
  · simpa [coordinates] using fold_size row v (List.range v.size) zero (by simp [zero])
  · intro i left right
    have hi : i < 256 := by simpa [coordinates] using right
    have hz : zero[i]! = 0 := by
      rw [getElem!_pos _ _ (by simpa [zero] using hi)]
      simp [zero]
    rw [← getElem!_pos _ i left]
    simpa [coordinates, dotProduct, hz] using
      fold_coeff row v (List.range v.size) zero hi (by rw [hz]; exact modulus_pos)

private theorem row_size (xs : Array α) (f : α → Nat → Nat) {r : Nat} (hr : r < xs.size) :
    ((xs.map (fun a => coordinates (f a)))[r]!).size = 256 := by
  rw [getElem!_pos _ r (by simpa using hr)]
  simp [coordinates]

private theorem column_lt (xs : Array α) (f : α → Nat → Nat) (hf : ∀ a i, f a i < q)
    (r : Nat) {i : Nat} (hi : i < 256) :
    ((xs.map (fun a => coordinates (f a)))[r]!)[i]! < q := by
  by_cases hr : r < xs.size
  · rw [getElem!_pos _ r (by simpa using hr), Array.getElem_map]
    rw [getElem!_pos _ i (by simpa [coordinates] using hi)]
    simpa only [coordinates, Array.getElem_ofFn] using hf xs[r] i
  · rw [getElem!_neg _ r (by simpa using hr)]
    change (#[] : Poly)[i]! < q
    rw [getElem!_neg _ i (by simp)]
    exact modulus_pos

theorem scalarProduct_row_size (c : Poly) (v : Array Poly) {r : Nat} (hr : r < v.size) :
    ((MlDsa.ScalarVectorNTT c v)[r]!).size = 256 := by
  rw [scalarProduct_eq]
  exact row_size v _ hr

theorem matrixProduct_row_size (M : Array (Array Poly)) (v : Array Poly) {r : Nat}
    (hr : r < M.size) : ((MlDsa.MatrixVectorNTT M v)[r]!).size = 256 := by
  rw [matrixProduct_eq]
  exact row_size M _ hr

theorem scalarProduct_column_lt (c : Poly) (v : Array Poly) (r : Nat) {i : Nat}
    (hi : i < 256) : ((MlDsa.ScalarVectorNTT c v)[r]!)[i]! < q := by
  rw [scalarProduct_eq]
  exact column_lt v (fun b j => c[j]! * b[j]! % q) (fun _ _ => Nat.mod_lt _ modulus_pos) r hi

theorem matrixProduct_column_lt (M : Array (Array Poly)) (v : Array Poly) (r : Nat) {i : Nat}
    (hi : i < 256) : ((MlDsa.MatrixVectorNTT M v)[r]!)[i]! < q := by
  rw [matrixProduct_eq]
  exact column_lt M (fun row => dotProduct row v) (fun _ _ => Nat.mod_lt _ modulus_pos) r hi

end SafeVote.Sig.MlSpec
