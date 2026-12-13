import SafeVote.Sig.Keccak

namespace SafeVote.Sig.KeccakSpec

/-- XOR one rate block into the state in lane order, then apply KECCAK-p. -/
def machineBlock (P : ByteArray) (r : Nat) (S : Keccak.State) (i : Nat) : Keccak.State :=
  Keccak.keccakP (.ofLanes fun x y =>
    if 8 * (x + 5 * y) < r then
      S.lane x y ^^^ Keccak.laneAt P (i * r + 8 * (x + 5 * y))
    else S.lane x y)

/-- The SHAKE sponge starts squeezing at byte zero after absorbing every
    block of the suffixed, padded message in order. -/
theorem absorb_eq (c : Nat) (M : ByteArray) :
    Keccak.absorb c 0x1F M =
      let r := (1600 - c) / 8
      let P := M ++ Keccak.pad 0x1F r M.size
      ⟨(List.range (P.size / r)).foldl (machineBlock P r) {}, r, 0⟩ := by
  let r := (1600 - c) / 8
  let P := M ++ Keccak.pad 0x1F r M.size
  apply congrArg (fun S => Keccak.Sponge.mk S r 0)
  change forIn (m := Id) [0:P.size / r] ({} : Keccak.State)
    (fun i s => pure (.yield (machineBlock P r s i))) =
    (List.range (P.size / r)).foldl (machineBlock P r) {}
  simp [Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size, List.range_eq_range']
  rfl

end SafeVote.Sig.KeccakSpec
