import SafeVote.Format2.LogEntry

/-! Binary inputs for the experimental browser verifier. No diagnostic
    renderers, example schemas, JSON commands or checkpoint trust policy. -/
namespace SafeVote.BrowserFormat2
open Cbor

private def checked {α : Type} (size : Nat) (result : Except Refusal α) : String :=
  match result with
  | .error e => "refuse " ++ e.code
  | .ok _ => s!"accept {size}"

/-- The byte count is useful when checking a prefix in a larger buffer.
    Report the leaf only after the complete entry has passed its codec. -/
@[export sv_format2_cbor]
def check (op depth limit : UInt32) (input : ByteArray) : String :=
  let limits : Limits := { depth := depth.toNat, size := limit.toNat }
  match op.toNat with
  | 0 => checked input.size (decode limits input)
  | 1 =>
    match decodePrefix limits input with
    | .error e => "refuse " ++ e.code
    | .ok (_, rest) => s!"accept {input.size - rest.size}"
  | 2 => checked input.size (Codec.token.decode limits input)
  | 3 => checked input.size ((Codec.text limits.size).decode limits input)
  | 4 =>
    match Format2.LogEntry.decode limits input with
    | .error code => "refuse " ++ code
    | .ok _ => s!"accept {input.size} {Hash.Sha256.Hex.encode (Log.leafHash input)}"
  | _ => "refuse unsupported"

/-- Host framing only: the two digests, then the consecutive proof hashes.
    For inclusion these are the leaf and root. For consistency both are roots. -/
@[export sv_format2_proof]
def proof (op : UInt32) (a b : UInt64) (input : ByteArray) : Bool := Id.run do
  if a.toNat > Log.maxNumber || b.toNat > Log.maxNumber ||
      input.size < 64 || input.size % 32 != 0 || input.size > 66 * 32 then return false
  let first := input.extract 0 32
  let second := input.extract 32 64
  let path := (List.range ((input.size - 64) / 32)).map fun i =>
    input.extract (64 + i * 32) (96 + i * 32)
  match op.toNat with
  | 0 => return Log.verifyInclusion a.toNat b.toNat first path second
  | 1 => return Log.verifyConsistency a.toNat b.toNat first second path
  | _ => return false

end SafeVote.BrowserFormat2
