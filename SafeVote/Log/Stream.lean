import SafeVote.Log.Merkle

/-! # One-pass replay of a public entry stream under two checkpoint roots -/
namespace SafeVote.Log.Stream
open SafeVote.Profile (Bytes)

/-- Read exactly `count` leaf hashes in order. The first result is the RFC
    tree root through `prior` leaves. The second is the root of the full
    stream. Only one sibling result per tree level survives a read. -/
def roots [Monad m] (readLeaf : m Bytes) (prior count : Nat) : m (Bytes × Bytes) := do
  if count = 0 then return (emptyHash, emptyHash)
  else if count = 1 then
    let h ← readLeaf
    return (if prior = 0 then emptyHash else h, h)
  else
    let k := split count
    let (oldLeft, left) ← roots readLeaf (min prior k) k
    let (oldRight, right) ← roots readLeaf (prior - k) (count - k)
    let full := nodeHash left right
    return (if count ≤ prior then full else if prior ≤ k then oldLeft
      else nodeHash left oldRight, full)
termination_by count
decreasing_by
  · exact split_lt (by omega)
  · have := split_pos count
    omega

/-- Sequential reference source. The theorem only uses it with all requested
    hashes available and leaves the suffix untouched. -/
def nextHash : StateM (List Bytes) Bytes :=
  fun xs => (xs.headD emptyHash, xs.tail)

theorem roots_exact (hs rest : List Bytes) (prior : Nat) :
    (roots nextHash prior hs.length).run (hs ++ rest) =
      ((root (hs.take prior), root hs), rest) := by
  induction n : hs.length using Nat.strongRecOn generalizing hs prior rest with
  | ind n ih =>
    subst n
    rw [roots]
    split
    · rename_i h
      have : hs = [] := List.length_eq_zero_iff.mp h
      subst hs
      simp [root] <;> rfl
    · split
      · rename_i h
        obtain ⟨x, hx⟩ := List.length_eq_one_iff.mp h
        subst hs
        cases prior <;> simp [root] <;> rfl
      · rename_i hOne
        let k := split hs.length
        have hk : k < hs.length := split_lt (by omega)
        have hpos : 0 < k := split_pos _
        have hl : (hs.take k).length = k := by simp [Nat.min_eq_left (Nat.le_of_lt hk)]
        have hr : (hs.drop k).length = hs.length - k := by simp
        have left := ih k hk (hs.take k) (hs.drop k ++ rest) (min prior k) hl
        rw [← List.append_assoc, List.take_append_drop] at left
        have right := ih (hs.length - k) (by omega) (hs.drop k) rest (prior - k) hr
        change (let (x, s) := (roots nextHash (min prior k) k).run (hs ++ rest)
                let (y, t) := (roots nextHash (prior-k) (hs.length-k)).run s
                ((if hs.length ≤ prior then nodeHash x.2 y.2 else if prior ≤ k then x.1
                   else nodeHash x.2 y.1, nodeHash x.2 y.2), t)) = _
        simp only [left, right]
        have full : root hs = nodeHash (root (hs.take k)) (root (hs.drop k)) := by
          rw [root, dite_eq_right (by omega)]
        rw [full]
        by_cases ht : hs.length ≤ prior
        · simp [ht, List.take_of_length_le ht, full]
        · have plen : (hs.take prior).length = prior := by simp [Nat.min_eq_left (by omega : prior ≤ hs.length)]
          by_cases hp : prior ≤ k
          · simp [ht, hp, List.take_take, Nat.min_eq_left hp]
          · have hp' : k < prior := by omega
            have sp : split prior = k := split_eq hp' (by omega)
            have step : root (hs.take prior) =
                nodeHash (root (hs.take k)) (root ((hs.drop k).take (prior-k))) := by
              rw [root, dite_eq_right (by omega), plen, sp, List.take_take, Nat.min_eq_left (by omega : k ≤ prior)]
              rw [List.drop_take]
            simp [ht, hp, step]
end SafeVote.Log.Stream
