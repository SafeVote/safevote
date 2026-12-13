import SafeVote.Sig.Sha512State

namespace SafeVote.Sig.Sha512Spec

/-- The SHA-512/SHA-384 block loop visits each 128-byte block of the padded
    message in order, starting with the caller's initial eight words. -/
theorem hash_blocks (H : Sha512.Words) (M : ByteArray) :
    Sha512.hash H M = (List.range ((Sha512.pad M).size / 128)).foldl (machineBlock (Sha512.pad M)) H := by
  change forIn (m := Id) [0:(Sha512.pad M).size / 128] H
    (fun i h => pure (.yield (machineBlock (Sha512.pad M) h i))) = _
  simp [Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size, List.range_eq_range']
  rfl

end SafeVote.Sig.Sha512Spec
