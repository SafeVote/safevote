import SafeVote.Format2.OpenColumnProduct
import SafeVote.Format2.ShuffleOpening
import SafeVote.Profile.Columns

/-! Algebraic reference for the two public opening paths. The exponent
is a mathematical witness. No participant needs to reconstruct it. -/
namespace SafeVote.Format2.OpenDecrypt
open Profile

def clear (x : Nat) (ct : Cipher) : Nat :=
  mul (power (power ct.a x) (q-1)) ct.b

def rowValue (x j : Nat) (row : List ShuffleOpening.Cell) : Nat :=
  (row[j]?.map fun c => clear x (ShuffleOpening.decode c)).getD 1

def rowProduct (x j : Nat) (rows : ShuffleOpening.Rows) : Nat :=
  OpenColumnProduct.product (rowValue x j) rows

theorem clear_times (x : Nat) (a b : Cipher) :
    clear x (a.times b) = mul (clear x a) (clear x b) := by
  simp only [clear,Cipher.times,mul_power]
  exact mul_mul_mul_comm ..

theorem clear_one (x : Nat) : clear x ⟨1,1⟩ = 1 := by
  simp only [clear,one_power,mul_one (show 1 < p from one_lt_p)]

theorem clear_lt (x : Nat) (c : Cipher) : clear x c < p := mul_lt ..

end SafeVote.Format2.OpenDecrypt
