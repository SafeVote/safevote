import SafeVote.Format2.ShuffleOpening
import SafeVote.Profile.FixedDecode

/-! Convert the two coordinate equations supplied by a shuffle extractor into
the positive reencryption mask used by the integer-profile plaintext theorem. -/
namespace SafeVote.Format2.ShuffleRefresh
open Profile ShuffleOpening

/-- The exact widths distinguish the signed wire cells from alternate byte
representations of the same integers. -/
def Canonical (c : Cell) : Prop :=
  c.1.size = 512 ∧ c.2.size = 512 ∧ int4096.InGroup (decode c)

/-- A single extracted response removes the mask from both output coordinates.
Each position can have its own response. -/
structure Extracted (key : Nat) (before after : Cell) : Prop where
  input : Canonical before
  output : Canonical after
  equations : ∃ z, z < q ∧
    num before.1 = mul (num after.1) (power g z) ∧
    num before.2 = mul (num after.2) (power key z)

private theorem unmask {x y base z : Nat} (output : member y = true)
    (baseMember : member base = true) (bound : z < q)
    (related : x = mul y (power base z)) :
    mul x (power base ((q - z) % q)) = y := by
  have order := (member_iff.mp baseMember).2.2
  have exponents : z + (q - z) = q := by omega
  rw [related, ← power_order order (q - z), mul_assoc, power_add, exponents, order,
    mul_one (member_iff.mp output).2.1]

private theorem point_of_width (b : Bytes) (width : b.size = 512) : point (num b) = b := by
  change fixed 512 (num b) = b
  rw [← width]
  exact fixed_num b

/-- The inverse scalar is zero for a zero response and is strictly below
the group order in every case. The equality is of encoded cells. -/
theorem reencrypts_of_extracted {key : Nat} {before after : Cell}
    (keyMember : member key = true) (h : Extracted key before after) :
    Reencrypts key before after := by
  obtain ⟨z, bound, pad, data⟩ := h.equations
  obtain ⟨wa, wb, ha, hb⟩ := h.output
  change member (num after.1) = true at ha
  change member (num after.2) = true at hb
  let s := (q - z) % q
  refine ⟨s, Nat.mod_lt _ q_pos, ?_⟩
  change after = (point (mul (num before.1) (power g s)),
    point (mul (num before.2) (mul (power key s) (power g 0))))
  rw [power_zero, mul_one (power_lt key s), unmask ha g_member bound pad,
    unmask hb keyMember bound data, point_of_width after.1 wa, point_of_width after.2 wb]

private theorem mapAligned {r t : α → β → Prop} {xs : List α} {ys : List β}
    (f : ∀ x y, r x y → t x y) (pairs : Aligned r xs ys) : Aligned t xs ys := by
  induction pairs with
  | nil => exact .nil
  | cons h _ ih => exact .cons (f _ _ h) ih

/-- The extracted permutation orders complete rows. Every cell in that one
ordering then supplies a forward reencryption under the election key. -/
theorem stage_of_extracted {key : Nat} {before ordered after : Rows}
    (keyMember : member key = true) (order : before.Perm ordered)
    (cells : Aligned (Aligned (Extracted key)) ordered after) : Stage key before after := by
  refine ⟨ordered, order, mapAligned (fun _ _ row => ?_) cells⟩
  exact mapAligned (fun _ _ cell => reencrypts_of_extracted keyMember cell) row

end SafeVote.Format2.ShuffleRefresh
