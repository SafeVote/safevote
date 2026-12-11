import SafeVote.Format2.ShuffleMatrix

/-! # Recover individual ciphertext equations from shuffle batches

Columns of U are batch challenges, columns of V are the row coefficients
extracted from the corresponding forks. A right inverse R of U isolates each
input. The *same* V R acts on every output column and on both coordinates.
A permutation criterion for V R is a separate obligation. -/
namespace SafeVote.Format2.ShuffleBatch
open Profile ShuffleMatrix

abbrev Matrix (n m : Nat) := Fin n → Fin m → Scalar

def col (a : Matrix n m) (j : Fin m) : Fin n → Scalar := fun i => a i j

def RightInverse (u : Matrix n m) (r : Matrix m n) : Prop :=
  ∀ i j, compose u r i j = indicator i j

/-- For one component across all rows of a single ciphertext column, each
    challenge combines the inputs, and each fork yields an opening in terms
    of the output and a mask relative to the component's base. -/
def Relations (base : Nat) (input output : Fin n → Nat) (u v : Matrix n m)
    (masks : Fin m → Scalar) : Prop :=
  ∀ j, multiExp input (col u j) =
    mul (power base (masks j).val) (multiExp output (col v j))

theorem recover_at {u v : Matrix n m} {r : Matrix m n} (inv : RightInverse u r)
    {base : Nat} (hb : member base = true) {input output : Fin n → Nat}
    (hi : ∀ i, member (input i) = true) (ho : ∀ i, member (output i) = true)
    {masks : Fin m → Scalar} (rel : Relations base input output u v masks) (i : Fin n) :
    input i = mul (power base (dot masks (col r i)).val)
      (multiExp output (col (compose v r) i)) := by
  have isolate : col (compose u r) i = (fun j => indicator j i) := funext (fun j => inv j i)
  have batch := congrArg (fun f => multiExp f (col r i)) (funext rel)
  change multiExp (fun j => multiExp input (fun k => u k j)) (fun j => r j i) =
    multiExp (fun j => mul (power base (masks j).val)
      (multiExp output (fun k => v k j))) (fun j => r j i) at batch
  rw [multiExp_mul, multiExp_power base hb, multiExp_compose input hi,
      multiExp_compose output ho] at batch
  change multiExp input (col (compose u r) i) = _ at batch
  rw [isolate, multiExp_single input hi i] at batch
  exact batch

/-- Recover one mask for both coordinates. The selected output index comes
    from the common coefficient matrix, independently of the column. -/
theorem recover_cell {u v : Matrix n m} {r : Matrix m n} (inv : RightInverse u r)
    {key : Nat} (hk : member key = true) {a b a' b' : Fin n → Nat}
    (ha : ∀ i, member (a i) = true) (hb : ∀ i, member (b i) = true)
    (ha' : ∀ i, member (a' i) = true) (hb' : ∀ i, member (b' i) = true)
    {masks : Fin m → Scalar} (left : Relations g a a' u v masks)
    (right : Relations key b b' u v masks) (i j : Fin n)
    (selected : ∀ k, compose v r k i = indicator k j) :
    ∃ z < q, a i = mul (a' j) (power g z) ∧ b i = mul (b' j) (power key z) := by
  have pick : col (compose v r) i = (fun k => indicator k j) := funext selected
  have x := recover_at inv g_member ha ha' left i
  have y := recover_at inv hk hb hb' right i
  rw [pick, multiExp_single a' ha' j, mul_comm] at x
  rw [pick, multiExp_single b' hb' j, mul_comm] at y
  exact ⟨_, (dot masks (col r i)).isLt, x, y⟩

end SafeVote.Format2.ShuffleBatch
