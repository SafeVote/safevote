/-!
# SHA-384 and SHA-512

FIPS 180-4 (August 2015) for byte strings: §§4.1.3, 4.2.3, 5.1.2, 5.2.2, 5.3.4, 5.3.5, 6.4 and
6.5. Sha512Spec.lean proves both digest functions match the bit-vector specification.
-/

namespace SafeVote.Sig.Sha512

abbrev Bytes := ByteArray

/-- §3.2: rotate right and shift right on 64-bit words, for `0 < n < 64`. -/
def ROTR (n x : UInt64) : UInt64 := (x >>> n) ||| (x <<< (64 - n))
def SHR (n x : UInt64) : UInt64 := x >>> n

/-- §4.1.3, (4.8) to (4.13). -/
def Ch (x y z : UInt64) : UInt64 := (x &&& y) ^^^ (~~~x &&& z)
def Maj (x y z : UInt64) : UInt64 := (x &&& y) ^^^ (x &&& z) ^^^ (y &&& z)
def «Σ0» (x : UInt64) : UInt64 := ROTR 28 x ^^^ ROTR 34 x ^^^ ROTR 39 x
def «Σ1» (x : UInt64) : UInt64 := ROTR 14 x ^^^ ROTR 18 x ^^^ ROTR 41 x
def σ0 (x : UInt64) : UInt64 := ROTR 1 x ^^^ ROTR 8 x ^^^ SHR 7 x
def σ1 (x : UInt64) : UInt64 := ROTR 19 x ^^^ ROTR 61 x ^^^ SHR 6 x

/-- §4.2.3: the eighty constant words, copied by script from the text of the standard. -/
def K : Array UInt64 := #[
  0x428a2f98d728ae22, 0x7137449123ef65cd, 0xb5c0fbcfec4d3b2f, 0xe9b5dba58189dbbc,
  0x3956c25bf348b538, 0x59f111f1b605d019, 0x923f82a4af194f9b, 0xab1c5ed5da6d8118,
  0xd807aa98a3030242, 0x12835b0145706fbe, 0x243185be4ee4b28c, 0x550c7dc3d5ffb4e2,
  0x72be5d74f27b896f, 0x80deb1fe3b1696b1, 0x9bdc06a725c71235, 0xc19bf174cf692694,
  0xe49b69c19ef14ad2, 0xefbe4786384f25e3, 0x0fc19dc68b8cd5b5, 0x240ca1cc77ac9c65,
  0x2de92c6f592b0275, 0x4a7484aa6ea6e483, 0x5cb0a9dcbd41fbd4, 0x76f988da831153b5,
  0x983e5152ee66dfab, 0xa831c66d2db43210, 0xb00327c898fb213f, 0xbf597fc7beef0ee4,
  0xc6e00bf33da88fc2, 0xd5a79147930aa725, 0x06ca6351e003826f, 0x142929670a0e6e70,
  0x27b70a8546d22ffc, 0x2e1b21385c26c926, 0x4d2c6dfc5ac42aed, 0x53380d139d95b3df,
  0x650a73548baf63de, 0x766a0abb3c77b2a8, 0x81c2c92e47edaee6, 0x92722c851482353b,
  0xa2bfe8a14cf10364, 0xa81a664bbc423001, 0xc24b8b70d0f89791, 0xc76c51a30654be30,
  0xd192e819d6ef5218, 0xd69906245565a910, 0xf40e35855771202a, 0x106aa07032bbd1b8,
  0x19a4c116b8d2d0c8, 0x1e376c085141ab53, 0x2748774cdf8eeb99, 0x34b0bcb5e19b48a8,
  0x391c0cb3c5c95a63, 0x4ed8aa4ae3418acb, 0x5b9cca4f7763e373, 0x682e6ff3d6b2b8a3,
  0x748f82ee5defb2fc, 0x78a5636f43172f60, 0x84c87814a1f0ab72, 0x8cc702081a6439ec,
  0x90befffa23631e28, 0xa4506cebde82bde9, 0xbef9a3f7b2c67915, 0xc67178f2e372532b,
  0xca273eceea26619c, 0xd186b8c721c0c207, 0xeada7dd6cde0eb1e, 0xf57d4f7fee6ed178,
  0x06f067aa72176fba, 0x0a637dc5a2c898a6, 0x113f9804bef90dae, 0x1b710b35131c471b,
  0x28db77f523047d84, 0x32caab7b40c72493, 0x3c9ebe0a15c9bebc, 0x431d67c49c100d4c,
  0x4cc5d4becb3e42b6, 0x597f299cfc657e2a, 0x5fcb6fab3ad6faec, 0x6c44198c4a475817]

/-- Eight 64-bit words: a hash value `H⁽ⁱ⁾` or the working variables `a` to `h`. -/
structure Words where
  a : UInt64
  b : UInt64
  c : UInt64
  d : UInt64
  e : UInt64
  f : UInt64
  g : UInt64
  h : UInt64

/-- §5.3.4: the initial hash value of SHA-384. -/
def sha384H0 : Words :=
  ⟨0xcbbb9d5dc1059ed8, 0x629a292a367cd507, 0x9159015a3070dd17, 0x152fecd8f70e5939,
   0x67332667ffc00b31, 0x8eb44a8768581511, 0xdb0c2e0d64f98fa7, 0x47b5481dbefa4fa4⟩

/-- §5.3.5: the initial hash value of SHA-512. -/
def sha512H0 : Words :=
  ⟨0x6a09e667f3bcc908, 0xbb67ae8584caa73b, 0x3c6ef372fe94f82b, 0xa54ff53a5f1d36f1,
   0x510e527fade682d1, 0x9b05688c2b3e6c1f, 0x1f83d9abfb41bd6b, 0x5be0cd19137e2179⟩

/-- An integer as `width` bytes, most significant first. -/
def bigEndian (width n : Nat) : Bytes :=
  ⟨(Array.range width).map fun i => (n >>> (8 * (width - 1 - i))).toUInt8⟩

/-- §5.1.2 for a message of whole bytes: the bit 1, then `k` zero bits with
    `ℓ + 1 + k ≡ 896 mod 1024`, then the length `ℓ` in bits as a 128-bit integer. -/
def pad (M : Bytes) : Bytes :=
  let zeroBytes := (111 + 128 - M.size % 128) % 128
  M ++ ⟨#[0x80]⟩ ++ ⟨Array.replicate zeroBytes 0⟩ ++ bigEndian 16 (8 * M.size)

/-- §5.2.2: the 64-bit word at `off`, most significant byte first. -/
def word (P : Bytes) (off : Nat) : UInt64 := Id.run do
  let mut w : UInt64 := 0
  for j in [0:8] do
    w := (w <<< 8) ||| P[off + j]!.toUInt64
  return w

/-- §6.4: the final hash value `H⁽ᴺ⁾` of the message `M` from the initial hash value `H0`. -/
def hash (H0 : Words) (M : Bytes) : Words := Id.run do
  let P := pad M
  let mut H := H0
  for i in [0:P.size / 128] do
    -- 1. Prepare the message schedule.
    let mut W : Array UInt64 := Array.emptyWithCapacity 80
    for t in [0:16] do
      W := W.push (word P (128 * i + 8 * t))
    for t in [16:80] do
      W := W.push (σ1 W[t - 2]! + W[t - 7]! + σ0 W[t - 15]! + W[t - 16]!)
    -- 2. Initialize the eight working variables.
    let mut v := H
    -- 3. For t = 0 to 79.
    for t in [0:80] do
      let T1 := v.h + «Σ1» v.e + Ch v.e v.f v.g + K[t]! + W[t]!
      let T2 := «Σ0» v.a + Maj v.a v.b v.c
      v := ⟨T1 + T2, v.a, v.b, v.c, v.d + T1, v.e, v.f, v.g⟩
    -- 4. Compute the intermediate hash value.
    H := ⟨v.a + H.a, v.b + H.b, v.c + H.c, v.d + H.d, v.e + H.e, v.f + H.f, v.g + H.g, v.h + H.h⟩
  return H

/-- The words of a hash value as bytes, each word most significant byte first. -/
def bytes (words : List UInt64) : Bytes :=
  words.foldl (fun out w => out ++ bigEndian 8 w.toNat) ByteArray.empty

/-- §6.4. -/
def sha512 (M : Bytes) : Bytes :=
  let H := hash sha512H0 M
  bytes [H.a, H.b, H.c, H.d, H.e, H.f, H.g, H.h]

/-- §6.5: SHA-512 from the initial hash value of §5.3.4, truncated to its left-most 384 bits. -/
def sha384 (M : Bytes) : Bytes :=
  let H := hash sha384H0 M
  bytes [H.a, H.b, H.c, H.d, H.e, H.f]

end SafeVote.Sig.Sha512
