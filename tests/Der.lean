import SafeVote.Sig.Ecdsa

open SafeVote.Sig.Ecdsa

private def check (label : String) (wire : List UInt8) (expected : Option (Nat × Nat)) : IO Unit := do
  let actual := decodeDer ⟨wire.toArray⟩
  unless actual == expected do
    throw (IO.userError s!"{label}: expected {expected}, got {actual}")

/-- With the literal headers supplied by the test, the first INTEGER is 1
    followed by zero octets and the second INTEGER is 1. -/
private def largePair (sequenceLength integerLength : List UInt8) (zeroCount : Nat) : List UInt8 :=
  [0x30] ++ sequenceLength ++ [2] ++ integerLength ++ [1] ++ List.replicate zeroCount 0 ++ [2,1,1]

def main : IO Unit := do
  check "zero and 127" [0x30,6, 2,1,0, 2,1,0x7f] (some (0,127))
  check "128 and positive sign padding" [0x30,9, 2,2,0,0x80, 2,3,0,0xff,0xff]
    (some (128,65535))

  -- Each pair uses the same INTEGERs under a shortest and an overlong SEQUENCE length.
  let boundaries : List (Nat × List UInt8 × List UInt8 × List UInt8 × Nat) :=
    [(127,[127],[0x81,127],[122],121),
     (128,[0x81,128],[0x82,0,128],[123],122),
     (255,[0x81,255],[0x82,0,255],[0x81,249],248),
     (256,[0x82,1,0],[0x83,0,1,0],[0x81,250],249)]
  for (length, shortest, overlong, integerHeader, zeros) in boundaries do
    check s!"sequence length {length}" (largePair shortest integerHeader zeros) (some (256 ^ zeros,1))
    check s!"overlong sequence length {length}" (largePair overlong integerHeader zeros) none

  -- The SEQUENCE lengths include the extra length octet in each refusal,
  -- so only the nested INTEGER length can account for the result.
  check "127-byte integer" (largePair [0x81,132] [127] 126) (some (256 ^ 126,1))
  check "overlong 127-byte integer" (largePair [0x81,133] [0x81,127] 126) none
  check "128-byte integer" (largePair [0x81,134] [0x81,128] 127) (some (256 ^ 127,1))
  check "overlong 128-byte integer" (largePair [0x81,135] [0x82,0,128] 127) none

  let invalid : List (String × List UInt8) :=
    [("negative first integer", [0x30,6, 2,1,0x80, 2,1,1]),
     ("negative second integer", [0x30,6, 2,1,1, 2,1,0xff]),
     ("empty integer", [0x30,5, 2,0, 2,1,1]),
     ("redundant sign octet", [0x30,7, 2,1,1, 2,2,0,0x7f]),
     ("missing second integer", [0x30,3, 2,1,1]),
     ("wrong integer tag", [0x30,6, 2,1,1, 4,1,1]),
     ("truncated integer", [0x30,6, 2,1,1, 2,2,1]),
     ("truncated sequence length", [0x30,0x82,1]),
     ("indefinite sequence", [0x30,0x80, 2,1,1, 2,1,1, 0,0]),
     ("third integer inside sequence", [0x30,9, 2,1,1, 2,1,1, 2,1,1]),
     ("trailing byte outside sequence", [0x30,6, 2,1,1, 2,1,1, 0])]
  for (label, wire) in invalid do check label wire none
  IO.println "Checked ECDSA DER integer and length boundaries, malformed pairs and trailing bytes."
