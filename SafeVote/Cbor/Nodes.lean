import SafeVote.Cbor.Head

namespace SafeVote.Cbor

/-- Allocation guard only. Count pending children of definite arrays
    without constructing any Values. Skip strings by byte length. On a
    malformed head defer to the canonical decoder, which stops there or
    earlier. Every successful preflight still requires full decoding. -/
def withinNodes (raw : ByteArray) : (fuel pending pos : Nat) → Bool
  | _, 0, _ => true
  | 0, _ + 1, _ => false
  | fuel + 1, pending + 1, pos =>
    if pos ≥ raw.size then true
    else
      let first := (Cbor.byte raw pos).toNat
      let major := first / 32
      let info := first % 32
      if major = 1 ∨ 5 ≤ major ∨ 28 ≤ info then true
      else match Cbor.argument raw raw.size .truncated info (pos + 1) with
        | .error _ => true
        | .ok (n, next) =>
          let left := if major = 4 then pending + n else pending
          let after := if major = 2 ∨ major = 3 then next + n else next
          if left > fuel then false else withinNodes raw fuel left after

end SafeVote.Cbor
