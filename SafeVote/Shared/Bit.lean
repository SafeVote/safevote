import SafeVote.Shared.Polynomial

/-! # The bit check for an additively masked sharing

On the honest indices, subtracting the mask from the public sharing recovers
the actual shares. A second, zero-constant mask hides the guardians' local
products. Interpolation at zero recovers the bit equation for the decoded
constant from the public checks at those indices. -/

namespace SafeVote.Shared
open SafeVote.Profile.Interpolation

/-- A degree-(k−1) sharing needs at least 2k−1 separated honest indices to
    recover the constant of its quadratic bit check. The actual shares have
    no assumed polynomial representation away from those indices. -/
theorem bit_sound {F : Type} [Lean.Grind.CommRing F]
    (k : Nat) (x : Nat → F) (d : Nat → Nat → F) (is : List Nat)
    (c m : F) (cs ms maskTail reportedTail : List F) (s : Nat → F)
    (bitRoots : ∀ a : F, a * (a - 1) = 0 → a = 0 ∨ a = 1)
    (distinct : is.Nodup) (separated : Separated x d is) (quorum : 2 * k - 1 ≤ is.length)
    (hc : cs.length < k) (hm : ms.length < k)
    (hMask : maskTail.length < 2 * k - 1) (hReported : reportedTail.length < 2 * k - 1)
    (masked : ∀ i ∈ is, value (c :: cs) (x i) = s i + value (m :: ms) (x i))
    (accepted : ∀ i ∈ is, s i * (s i - 1) + value (0 :: maskTail) (x i) =
      value (0 :: reportedTail) (x i)) : c - m = 0 ∨ c - m = 1 := by
  obtain ⟨shares, sharesLength, difference⟩ := sub_polynomial c m cs ms
  have represents (i : Nat) (hi : i ∈ is) : value ((c - m) :: shares) (x i) = s i := by
    rw [difference, masked i hi]
    grind
  obtain ⟨product, productLength, bitValue⟩ := bit_polynomial (c - m) shares
  obtain ⟨publicTail, publicLength, publicValue⟩ :=
    sub_polynomial (0 : F) 0 reportedTail maskTail
  have agree (i : Nat) (hi : i ∈ is) :
      value (((c - m) * ((c - m) - 1)) :: product) (x i) =
      value (((0 : F) - 0) :: publicTail) (x i) := by
    rw [bitValue, represents i hi, publicValue, ← accepted i hi]
    grind
  have hs : shares.length < k := Nat.lt_of_le_of_lt sharesLength (Nat.max_lt.mpr ⟨hc, hm⟩)
  have hp : product.length < is.length := by omega
  have hr : publicTail.length < is.length :=
    Nat.lt_of_lt_of_le (Nat.lt_of_le_of_lt publicLength (Nat.max_lt.mpr ⟨hReported, hMask⟩)) quorum
  apply bitRoots
  calc
    _ = total (fun i => weight x d i is * value (((c - m) * ((c - m) - 1)) :: product) (x i)) is :=
      (interpolation x d distinct separated _ _ hp).symm
    _ = total (fun i => weight x d i is * value (((0 : F) - 0) :: publicTail) (x i)) is :=
      total_congr fun i hi => congrArg (weight x d i is * ·) (agree i hi)
    _ = (0 : F) - 0 := interpolation x d distinct separated _ _ hr
    _ = 0 := by grind

end SafeVote.Shared
