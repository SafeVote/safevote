/-! # Deterministic CBOR

One encoding for everything that format 2 hashes or signs: RFC 8949 under the
deterministic rules of its section 4.2, cut down to the four major types of
chapter 2 of the format 2 specification (`docs/spec/02-encoding.md`), which are
unsigned integers, byte strings, text strings and arrays. Every value has
exactly one encoding and the decoder accepts nothing else.
`SafeVote/Cbor/Theorems.lean` states that about the definitions in this file,
which are the ones the executable runs.

This file imports nothing and reads no clock, file or network. -/

namespace SafeVote.Cbor

/-- Why bytes were refused. `decode` and `decodeFrom` answer with one of the
    first nine. The others are for the typed layer in `SafeVote/Cbor/Codec.lean`,
    which reads a decoded value against a schema. -/
inductive Refusal where
  /-- The input ends inside an item. -/
  | truncated
  /-- Bytes follow the one item the input should be. -/
  | trailing
  /-- An argument is longer than its value needs. -/
  | notShortest
  /-- Additional information 31 in one of the four major types: an indefinite length. -/
  | indefinite
  /-- Additional information 28, 29 or 30 in one of the four major types.
      RFC 8949 reserves them. -/
  | reserved
  /-- A text string that is not well-formed UTF-8. -/
  | badUtf8
  /-- A major type outside the four: a negative integer, a map, a tag, or a
      simple value or float, `false`, `true` and `null` among them. -/
  | majorType
  /-- Arrays nested deeper than the limit. -/
  | depthLimit
  /-- An item longer than the limit. -/
  | sizeLimit
  /-- A text with a C0 or C1 control character where none is allowed. -/
  | controlChar
  /-- A text that should be a token and is empty, too long, or has a byte no token has. -/
  | token
  /-- An item of another type than the schema has at this place. -/
  | wrongType
  /-- A string or an array whose length the schema does not allow. -/
  | wrongLength
  /-- An integer outside the range the schema gives it. -/
  | outOfRange
  /-- A text that should be one of an enumeration and is none of them. -/
  | unknownValue
  /-- A row whose type, or whose version of that type, this reader does not know. -/
  | unknownRow
  deriving DecidableEq, Repr

/-- The name of a refusal as every implementation prints it. Seven are codes of
    chapter 12 of the specification. The other nine name conditions that chapter
    has no code for yet: `encoding.truncated`, `encoding.trailing`,
    `encoding.reserved`, `encoding.depth`, `encoding.size` and the four that
    begin `schema.`. -/
def Refusal.code : Refusal → String
  | .truncated => "encoding.truncated"
  | .trailing => "encoding.trailing"
  | .notShortest => "encoding.not-shortest"
  | .indefinite => "encoding.indefinite"
  | .reserved => "encoding.reserved"
  | .badUtf8 => "encoding.bad-utf8"
  | .majorType => "encoding.major-type"
  | .depthLimit => "encoding.depth"
  | .sizeLimit => "encoding.size"
  | .controlChar => "encoding.control-char"
  | .token => "encoding.token"
  | .wrongType => "schema.type"
  | .wrongLength => "schema.length"
  | .outOfRange => "schema.range"
  | .unknownValue => "schema.value"
  | .unknownRow => "row.unknown-critical"

/-- The data model. An unsigned integer is below 2^64 by its type, and a text
    string is well-formed UTF-8 by its type: a Lean `String` is the UTF-8
    encoding of a list of Unicode scalar values. -/
inductive Value where
  | uint (n : UInt64)
  | bytes (b : ByteArray)
  | text (s : String)
  | array (items : List Value)

instance : Inhabited Value := ⟨.array []⟩

mutual
/-- How deeply arrays are nested: 0 for anything that is not an array, 1 for an
    array of such items. -/
def Value.depth : Value → Nat
  | .array items => depths items + 1
  | _ => 0
/-- The greatest depth among the items. -/
def depths : List Value → Nat
  | [] => 0
  | item :: rest => max item.depth (depths rest)
end

/-- What a decoder may spend on one item: how deeply its arrays may nest and how
    many bytes its encoding may have. A verifier that sets both bounds the
    memory one item can take, since every decoded item costs at least one byte. -/
structure Limits where
  depth : Nat
  size : Nat

/-! ## Encoding -/

/-- `acc` followed by `n` in `count` bytes, most significant first. -/
def writeNumber (acc : ByteArray) : (count n : Nat) → ByteArray
  | 0, _ => acc
  | count + 1, n => writeNumber (acc.push (UInt8.ofNat (n / 256 ^ count))) count n

/-- `acc` followed by the head of an item: the major type in the top three bits
    of the first byte and the argument `n` in the shortest of its five forms. -/
def writeHead (acc : ByteArray) (major n : Nat) : ByteArray :=
  if n < 24 then acc.push (UInt8.ofNat (major * 32 + n))
  else if n < 256 then writeNumber (acc.push (UInt8.ofNat (major * 32 + 24))) 1 n
  else if n < 65536 then writeNumber (acc.push (UInt8.ofNat (major * 32 + 25))) 2 n
  else if n < 4294967296 then writeNumber (acc.push (UInt8.ofNat (major * 32 + 26))) 4 n
  else writeNumber (acc.push (UInt8.ofNat (major * 32 + 27))) 8 n

mutual
/-- `acc` followed by the encoding of the value. -/
def Value.write (acc : ByteArray) : Value → ByteArray
  | .uint n => writeHead acc 0 n.toNat
  | .bytes b => writeHead acc 2 b.size ++ b
  | .text s => writeHead acc 3 s.utf8ByteSize ++ s.toUTF8
  | .array items => writeAll (writeHead acc 4 items.length) items
/-- `acc` followed by the encodings of the items, in order. -/
def writeAll (acc : ByteArray) : List Value → ByteArray
  | [] => acc
  | item :: rest => writeAll (item.write acc) rest
end

/-- The encoding of a value. -/
def encode (v : Value) : ByteArray := v.write .empty

/-- The encodings of the items one after another: a CBOR sequence, and the
    content of an array after its head. -/
def encodeAll (items : List Value) : ByteArray := writeAll .empty items

/-! ## Decoding -/

/-- The byte at `i`, or zero outside the input. No caller reads outside it. -/
@[inline] def byte (bs : ByteArray) (i : Nat) : UInt8 :=
  if h : i < bs.size then bs[i] else 0

/-- The `count` bytes from `pos` as one number, most significant first, after
    the digits already in `acc`. -/
def number (bs : ByteArray) : (count pos acc : Nat) → Nat
  | 0, _, acc => acc
  | count + 1, pos, acc => number bs count (pos + 1) (acc * 256 + (byte bs pos).toNat)

/-- How many bytes of argument follow the first byte for additional information 24 to 27. -/
def width (info : Nat) : Nat :=
  if info = 24 then 1 else if info = 25 then 2 else if info = 26 then 4 else 8

/-- The least argument each of those forms may carry. A smaller one has a shorter form. -/
def least (info : Nat) : Nat :=
  if info = 24 then 24 else if info = 25 then 256 else if info = 26 then 65536 else 4294967296

/-- The argument of a head whose additional information is `info`, below 28, and
    the position after it. `pos` is the position after the first byte, `stop` is
    where the readable input ends and `short` is the refusal for running into it. -/
def argument (bs : ByteArray) (stop : Nat) (short : Refusal) (info pos : Nat) :
    Except Refusal (Nat × Nat) :=
  if info < 24 then .ok (info, pos)
  else if stop < pos + width info then .error short
  else
    let n := number bs (width info) pos 0
    if n < least info then .error .notShortest else .ok (n, pos + width info)

/-- `count` items one after another from `pos`, each read by `item`, after the
    ones already in `acc`. -/
def items (item : Nat → Except Refusal (Value × Nat)) :
    (count pos : Nat) → (acc : Array Value) → Except Refusal (Array Value × Nat)
  | 0, pos, acc => .ok (acc, pos)
  | count + 1, pos, acc =>
    match item pos with
    | .error e => .error e
    | .ok (v, next) => items item count next (acc.push v)

/-- One item at `pos` with the position after it. The first byte decides, in
    this order: a major type outside the four is refused whatever its low bits;
    then additional information 28 to 30 is refused as reserved and 31 as an
    indefinite length; then the argument is read. A string must end before
    `stop`, a text string must be UTF-8, and an array needs one level of `depth`
    for its items. -/
def item (bs : ByteArray) (stop : Nat) (short : Refusal) :
    (depth pos : Nat) → Except Refusal (Value × Nat)
  | depth, pos =>
    if stop ≤ pos then .error short
    else
      let first := (byte bs pos).toNat
      let major := first / 32
      let info := first % 32
      if major = 1 ∨ 5 ≤ major then .error .majorType
      else if 28 ≤ info then .error (if info = 31 then .indefinite else .reserved)
      else
        match argument bs stop short info (pos + 1) with
        | .error e => .error e
        | .ok (n, next) =>
          if major = 0 then .ok (.uint (UInt64.ofNat n), next)
          else if major = 4 then
            match depth with
            | 0 => .error .depthLimit
            | depth + 1 =>
              match items (item bs stop short depth) n next #[] with
              | .error e => .error e
              | .ok (found, after) => .ok (.array found.toList, after)
          else if stop < next + n then .error short
          else
            let content := bs.extract next (next + n)
            if major = 2 then .ok (.bytes content, next + n)
            else if h : ByteArray.validateUTF8.go content 0 (Nat.zero_le _) = true then
              .ok (.text (String.fromUTF8 content (ByteArray.validateUTF8_eq_true_iff.mp h)),
                next + n)
            else .error .badUtf8

/-- One item that starts at `pos`, and the position after it. The item may nest
    arrays `limits.depth` deep and take `limits.size` bytes. If it would need
    more bytes the answer is `sizeLimit` when the input has more and `truncated`
    when it has not. Reading rows one after another is calling this with the
    position the last call returned. -/
def decodeFrom (limits : Limits) (bs : ByteArray) (pos : Nat) : Except Refusal (Value × Nat) :=
  item bs (min bs.size (pos + limits.size))
    (if pos + limits.size < bs.size then .sizeLimit else .truncated) limits.depth pos

/-- One item from the front of the input, and the bytes after it. -/
def decodePrefix (limits : Limits) (bs : ByteArray) : Except Refusal (Value × ByteArray) :=
  match decodeFrom limits bs 0 with
  | .error e => .error e
  | .ok (v, next) => .ok (v, bs.extract next bs.size)

/-- The one item that is the whole input. An input longer than the limit is
    refused before any of it is read. -/
def decode (limits : Limits) (bs : ByteArray) : Except Refusal Value :=
  if limits.size < bs.size then .error .sizeLimit
  else
    match decodeFrom limits bs 0 with
    | .error e => .error e
    | .ok (v, next) => if next < bs.size then .error .trailing else .ok v

end SafeVote.Cbor
