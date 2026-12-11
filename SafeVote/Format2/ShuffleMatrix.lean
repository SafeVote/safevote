import SafeVote.Profile.Int4096

/-! Rectangular scalar matrices acting on vectors of integer-suite group elements. -/
namespace SafeVote.Format2.ShuffleMatrix
open Profile

abbrev Scalar := Fin q

def dot (u v : Fin n → Scalar) : Scalar :=
  (List.finRange n).foldr (fun i acc => u i * v i + acc) ⟨0,q_pos⟩

def multiExp (bases : Fin n → Nat) (weights : Fin n → Scalar) : Nat :=
  (List.finRange n).foldr (fun i acc => mul (power (bases i) (weights i).val) acc) 1

def compose (a : Fin n → Fin m → Scalar) (b : Fin m → Fin k → Scalar)
    (i : Fin n) (j : Fin k) : Scalar :=
  dot (a i) (fun l => b l j)

theorem dot_succ (u v : Fin (n+1) → Scalar) :
    dot u v = u 0 * v 0 + dot (fun i => u i.succ) (fun i => v i.succ) := by
  simp [dot, List.finRange_succ, List.foldr_map]

theorem multiExp_succ (a : Fin (n+1) → Nat) (w : Fin (n+1) → Scalar) :
    multiExp a w = mul (power (a 0) (w 0).val) (multiExp (fun i => a i.succ) (fun i => w i.succ)) := by
  simp [multiExp, List.finRange_succ, List.foldr_map]

theorem multiExp_member (bases : Fin n → Nat) (hb : ∀ i, member (bases i) = true)
    (w : Fin n → Scalar) : member (multiExp bases w) = true := by
  induction n with
  | zero => exact member_one
  | succ n ih =>
    rw [multiExp_succ]
    exact member_mul (member_power (hb 0) _) (ih _ (fun i => hb i.succ) _)

theorem multiExp_mul (a b : Fin n → Nat) (w : Fin n → Scalar) :
    multiExp (fun i => mul (a i) (b i)) w = mul (multiExp a w) (multiExp b w) := by
  induction n with
  | zero => exact (one_mul (member_iff.mp member_one).2.1).symm
  | succ n ih =>
    rw [multiExp_succ, multiExp_succ a, multiExp_succ b, mul_power, ih]
    apply mul_mul_mul_comm

theorem multiExp_power (base : Nat) (h : member base = true) (u v : Fin n → Scalar) :
    multiExp (fun i => power base (u i).val) v = power base (dot u v).val := by
  induction n with
  | zero => exact (power_zero _).symm
  | succ n ih =>
    rw [multiExp_succ, dot_succ, power_power, ih, power_add]
    apply power_congr (member_iff.mp h).2.2
    simp only [Fin.val_add, Fin.val_mul, Nat.mod_mod, Nat.mod_add_mod]

theorem multiExp_one (w : Fin n → Scalar) : multiExp (fun _ => 1) w = 1 := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [multiExp_succ, one_power, ih, one_mul (member_iff.mp member_one).2.1]

theorem multiExp_dot (bases : Fin n → Nat) (hb : ∀ i, member (bases i) = true)
    (a : Fin n → Fin m → Scalar) (w : Fin m → Scalar) :
    multiExp (fun j => multiExp bases (fun i => a i j)) w =
      multiExp bases (fun i => dot (a i) w) := by
  induction n with
  | zero => exact multiExp_one w
  | succ n ih =>
    have expand : (fun j => multiExp bases (fun i => a i j)) =
        (fun j => mul (power (bases 0) (a 0 j).val)
          (multiExp (fun i => bases i.succ) (fun i => a i.succ j))) :=
      funext fun j => multiExp_succ bases (fun i => a i j)
    rw [expand, multiExp_mul, multiExp_power _ (hb 0), multiExp_succ bases,
      ih (fun i => bases i.succ) (fun i => hb i.succ) (fun i => a i.succ)]

/-- Evaluating every column of a matrix, then weighting those outputs by a
column of a second matrix, computes the corresponding column of their product. -/
theorem multiExp_compose (bases : Fin n → Nat) (hb : ∀ i, member (bases i) = true)
    (a : Fin n → Fin m → Scalar) (b : Fin m → Fin k → Scalar) (j : Fin k) :
    multiExp (fun l => multiExp bases (fun i => a i l)) (fun l => b l j) =
      multiExp bases (fun i => compose a b i j) :=
  multiExp_dot bases hb a (fun l => b l j)

/-- The selected column of the identity matrix. -/
def indicator (i j : Fin n) : Scalar :=
  if i = j then ⟨1,one_lt_q⟩ else ⟨0,q_pos⟩

theorem multiExp_zero (bases : Fin n → Nat) :
    multiExp bases (fun _ => ⟨0,q_pos⟩) = 1 := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [multiExp_succ, ih, power_zero, one_mul (member_iff.mp member_one).2.1]

theorem multiExp_single (bases : Fin n → Nat) (hb : ∀ i, member (bases i) = true)
    (selected : Fin n) : multiExp bases (fun i => indicator i selected) = bases selected := by
  induction n with
  | zero => exact selected.elim0
  | succ n ih =>
    refine Fin.cases ?_ (fun j => ?_) selected
    · rw [multiExp_succ]
      simp only [indicator, Fin.succ_ne_zero, ↓reduceIte, multiExp_zero,
        power_one (member_iff.mp (hb 0)).2.1, mul_one (member_iff.mp (hb 0)).2.1]
    · rw [multiExp_succ]
      have hn : (0 : Fin (n+1)) ≠ j.succ := Ne.symm (Fin.succ_ne_zero j)
      simp only [indicator, hn, ↓reduceIte, Fin.succ_inj, power_zero]
      rw [show multiExp (fun i => bases i.succ)
            (fun i => if i = j then (⟨1,one_lt_q⟩ : Scalar) else ⟨0,q_pos⟩) = bases j.succ from
          ih _ (fun i => hb i.succ) j, one_mul (member_iff.mp (hb j.succ)).2.1]

end SafeVote.Format2.ShuffleMatrix
