import SafeVote.Profile.Crypto

/-! # What the log formats share

The limits and the refusal codes of the log, and strict readers and printers
for the pieces every C2SP document shares: UTF-8, names, ASCII decimals and
canonical base64. Everything is read as bytes, never through a string type, so
that a second implementation can follow it exactly. -/

namespace SafeVote.Log
open SafeVote.Profile (Bytes)

/-- The largest size, index or timestamp this profile accepts: `2^53 - 1`.
    The C2SP documents allow 64 bits. An implementation that keeps numbers in
    IEEE doubles is exact up to this bound and no log will reach it. -/
def maxNumber : Nat := 9007199254740991

/-- The longest log entry, in bytes. An entry bundle gives the length of an
    entry two bytes (tlog-tiles). -/
def maxEntryBytes : Nat := 65535

/-! ## Refusal codes

The codes a verifier refuses with. They are those of the registry of the
format 2 draft (docs/spec/12-verification.md), and three it does not have yet:
`log.checkpoint`, `log.origin` and `log.tile`. -/

namespace Refusal

/-- The policy a verifier was given is not well formed. -/
def definition : String := "definition.invalid"
/-- A log entry is longer than `maxEntryBytes`. -/
def oversize : String := "row.oversize"
/-- The bytes are not a signed note that carries a checkpoint. -/
def checkpoint : String := "log.checkpoint"
/-- The checkpoint is well formed and is the checkpoint of another log. -/
def origin : String := "log.origin"
/-- The log's signature on a checkpoint is missing or does not verify. -/
def signature : String := "log.signature"
/-- An inclusion proof does not lead to the root of the checkpoint. -/
def inclusion : String := "log.inclusion"
/-- A consistency proof between two checkpoints does not verify. -/
def consistency : String := "log.consistency"
/-- A tile or an entry bundle is malformed, or a hash that is needed is not
    in the tiles given. -/
def tile : String := "log.tile"
/-- A line under a witness's key does not verify. -/
def cosignature : String := "close.cosignature"
/-- Fewer witnesses than the threshold cosigned with every one of their keys. -/
def quorum : String := "close.quorum"
/-- Two checkpoints give one size two different roots. -/
def conflict : String := "close.conflict"

end Refusal

/-- Whether the members of a list are pairwise different. -/
def distinct {α : Type} [BEq α] : List α → Bool
  | [] => true
  | x :: xs => !xs.contains x && distinct xs

/-- The UTF-8 bytes of a string literal. -/
def ascii (s : String) : Bytes := s.toUTF8

/-- One step of the UTF-8 reader of RFC 3629: the code points read so far, the
    continuation bytes still owed, the code point in progress and the range the
    next continuation byte must lie in. -/
private structure Utf8 where
  points : Array Nat := #[]
  owed : Nat := 0
  point : Nat := 0
  low : Nat := 0x80
  high : Nat := 0xbf

private def Utf8.lead (s : Utf8) (b : Nat) : Option Utf8 :=
  if b < 0x80 then some { s with points := s.points.push b }
  else if b < 0xc2 then none
  else if b < 0xe0 then some { s with owed := 1, point := b % 0x20 }
  else if b == 0xe0 then some { s with owed := 2, point := 0, low := 0xa0 }
  else if b == 0xed then some { s with owed := 2, point := 0xd, high := 0x9f }
  else if b < 0xf0 then some { s with owed := 2, point := b % 0x10 }
  else if b == 0xf0 then some { s with owed := 3, point := 0, low := 0x90 }
  else if b < 0xf4 then some { s with owed := 3, point := b % 8 }
  else if b == 0xf4 then some { s with owed := 3, point := 4, high := 0x8f }
  else none

private def Utf8.step (s : Utf8) (byte : UInt8) : Option Utf8 :=
  let b := byte.toNat
  if s.owed == 0 then s.lead b
  else if b < s.low || b > s.high then none
  else
    let point := s.point * 64 + b % 64
    if s.owed == 1 then
      some { points := s.points.push point }
    else some { s with owed := s.owed - 1, point, low := 0x80, high := 0xbf }

/-- The code points of a byte string that is well-formed UTF-8 (RFC 3629: no
    overlong forms, no surrogates, nothing above U+10FFFF), or `none`. -/
def utf8 (b : Bytes) : Option (List Nat) :=
  match b.data.foldlM Utf8.step {} with
  | some s => if s.owed == 0 then some s.points.toList else none
  | none => none

/-- The code points with the Unicode property `White_Space`. -/
def isSpace (c : Nat) : Bool :=
  (0x09 ≤ c && c ≤ 0x0d) || c == 0x20 || c == 0x85 || c == 0xa0 || c == 0x1680 ||
  (0x2000 ≤ c && c ≤ 0x200a) || c == 0x2028 || c == 0x2029 || c == 0x202f || c == 0x205f ||
  c == 0x3000

/-- A key name of a signed note: well-formed UTF-8 that is not empty and has no
    space, no plus sign and no control character below U+0020. -/
def keyName (b : Bytes) : Bool :=
  !b.isEmpty && (utf8 b).any fun points => points.all fun c => c ≥ 0x20 && c != 0x2b && !isSpace c

/-- A cosigner name or a log origin (tlog-cosignature): a key name of at most 255 bytes. -/
def cosignerName (b : Bytes) : Bool := b.size ≤ 255 && keyName b

/-- Text that may stand in a signed note: well-formed UTF-8 with no control
    character below U+0020 other than the newline. -/
def noteText (b : Bytes) : Bool :=
  (utf8 b).isSome && b.data.all fun c => c ≥ 0x20 || c == 0x0a

/-- A number written as an ASCII decimal with no leading zero, at most `maxNumber`. -/
def readDecimal (b : Bytes) : Option Nat :=
  if b.isEmpty || b.size > 16 || (b.size > 1 && b[0]! == 0x30) ||
      !b.data.all (fun c => 0x30 ≤ c && c ≤ 0x39) then none
  else
    let n := b.data.foldl (fun n c => n * 10 + (c.toNat - 0x30)) 0
    if n ≤ maxNumber then some n else none

/-- The ASCII decimal of a number. -/
def decimal (n : Nat) : Bytes := (toString n).toUTF8

private def base64Digit (c : UInt8) : Option Nat :=
  if 0x41 ≤ c && c ≤ 0x5a then some (c.toNat - 0x41)
  else if 0x61 ≤ c && c ≤ 0x7a then some (c.toNat - 0x61 + 26)
  else if 0x30 ≤ c && c ≤ 0x39 then some (c.toNat - 0x30 + 52)
  else if c == 0x2b then some 62
  else if c == 0x2f then some 63
  else none

private def base64Char (n : Nat) : UInt8 :=
  if n < 26 then (0x41 + n).toUInt8
  else if n < 52 then (0x61 + n - 26).toUInt8
  else if n < 62 then (0x30 + n - 52).toUInt8
  else if n == 62 then 0x2b
  else 0x2f

/-- Standard base64 (RFC 4648 §4) with `=` padding. Only the canonical encoding
    is read (§3.5): the unused bits of the last character are zero. -/
def readBase64 (b : Bytes) : Option Bytes := Id.run do
  if b.size % 4 != 0 then return none
  let groups := b.size / 4
  let mut out := ByteArray.empty
  for g in [0:groups] do
    let last := g + 1 == groups
    let c2 := b[4 * g + 2]!
    let c3 := b[4 * g + 3]!
    let some v0 := base64Digit b[4 * g]! | return none
    let some v1 := base64Digit b[4 * g + 1]! | return none
    out := out.push (v0 * 4 + v1 / 16).toUInt8
    if c2 == 0x3d then
      unless last && c3 == 0x3d && v1 % 16 == 0 do return none
    else
      let some v2 := base64Digit c2 | return none
      out := out.push (v1 % 16 * 16 + v2 / 4).toUInt8
      if c3 == 0x3d then
        unless last && v2 % 4 == 0 do return none
      else
        let some v3 := base64Digit c3 | return none
        out := out.push (v2 % 4 * 64 + v3).toUInt8
  return some out

/-- Canonical standard base64 with `=` padding. -/
def base64 (b : Bytes) : Bytes := Id.run do
  let mut out := ByteArray.empty
  for g in [0:(b.size + 2) / 3] do
    let x := b[3 * g]!.toNat
    let y := if 3 * g + 1 < b.size then b[3 * g + 1]!.toNat else 0
    let z := if 3 * g + 2 < b.size then b[3 * g + 2]!.toNat else 0
    out := (out.push (base64Char (x / 4))).push (base64Char (x % 4 * 16 + y / 16))
    out := out.push (if 3 * g + 1 < b.size then base64Char (y % 16 * 4 + z / 64) else 0x3d)
    out := out.push (if 3 * g + 2 < b.size then base64Char (z % 64) else 0x3d)
  return out

/-- The pieces of a byte string between occurrences of a separator. A string
    with `k` separators has `k + 1` pieces, some of which may be empty. -/
def splitBytes (b : Bytes) (separator : UInt8) : List Bytes :=
  let (done, current) := b.data.foldl
    (fun (state : List Bytes × Bytes) c =>
      if c == separator then (state.2 :: state.1, ByteArray.empty) else (state.1, state.2.push c))
    ([], ByteArray.empty)
  (current :: done).reverse

/-- A number as `width` bytes, most significant first. -/
def bigEndian (width n : Nat) : Bytes := SafeVote.Profile.fixed width n

end SafeVote.Log
