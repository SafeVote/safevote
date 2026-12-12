import SafeVote.Sig.Ecdsa

/-! Declarative byte grammar for the nonnegative ECDSA signature components
    of RFC 3279 §2.2.3. ECDSA checks the scalar range separately. -/
namespace SafeVote.Sig.Ecdsa.Der

/-- X.690 §§8.1.3 and 10.1. Use the short form below 128, otherwise
    the smallest possible number of big-endian length bytes. -/
inductive Length : Nat → Bytes → Prop where
  | short (n : Nat) (lt : n < 128) : Length n (ByteArray.empty.push n.toUInt8)
  | long (digits : Bytes) (pos : 0 < digits.size) (lt : digits.size < 127)
      (first : digits[0]! ≠ 0) (large : 128 ≤ toInt digits) :
      Length (toInt digits) (ByteArray.empty.push (128 + digits.size).toUInt8 ++ digits)

/-- A complete tagged value with its own definite length. -/
def Value (tag : UInt8) (contents raw : Bytes) : Prop :=
  ∃ header, Length contents.size header ∧ raw = ByteArray.empty.push tag ++ header ++ contents

/-- X.690 §8.3. A leading zero protects the sign bit of the next byte. -/
def Minimal (b : Bytes) : Prop :=
  0 < b.size ∧ b[0]! < 128 ∧ (b.size = 1 ∨ b[0]! ≠ 0 ∨ (128 : UInt8) ≤ b[1]!)

def Integer (n : Nat) (raw : Bytes) : Prop :=
  ∃ contents, Minimal contents ∧ toInt contents = n ∧ Value 0x02 contents raw

def Signature (r s : Nat) (raw : Bytes) : Prop :=
  ∃ a b, Integer r a ∧ Integer s b ∧ Value 0x30 (a ++ b) raw

end SafeVote.Sig.Ecdsa.Der
