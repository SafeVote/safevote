/-!
# SHA-3 and SHAKE

FIPS 202 (August 2015) for byte strings: the KECCAK-p[1600, 24] permutation, the sponge
construction, the four SHA-3 hash functions and the two extendable-output functions with
incremental output. KeccakSpec.lean proves the SHAKE128 and SHAKE256 byte streams.
The incremental input interface and four SHA-3 digests have separate test coverage.
-/

namespace SafeVote.Sig.Keccak

abbrev Bytes := ByteArray

/-- The state array of KECCAK-p[1600, 24] (§3.1): the 25 lanes `A[x, y]`, named `a x y`. Bit
    `A[x, y, z]` is the bit of weight `2 ^ z` in its lane, so `w = 64` and `l = 6`. Lanes are
    fields and not an array so that the compiled code keeps them unboxed. -/
structure State where
  a00 : UInt64 := 0
  a10 : UInt64 := 0
  a20 : UInt64 := 0
  a30 : UInt64 := 0
  a40 : UInt64 := 0
  a01 : UInt64 := 0
  a11 : UInt64 := 0
  a21 : UInt64 := 0
  a31 : UInt64 := 0
  a41 : UInt64 := 0
  a02 : UInt64 := 0
  a12 : UInt64 := 0
  a22 : UInt64 := 0
  a32 : UInt64 := 0
  a42 : UInt64 := 0
  a03 : UInt64 := 0
  a13 : UInt64 := 0
  a23 : UInt64 := 0
  a33 : UInt64 := 0
  a43 : UInt64 := 0
  a04 : UInt64 := 0
  a14 : UInt64 := 0
  a24 : UInt64 := 0
  a34 : UInt64 := 0
  a44 : UInt64 := 0

/-- The lane `A[x, y]`, with `x` and `y` taken modulo 5. -/
@[inline] def State.lane (A : State) (x y : Nat) : UInt64 :=
  match x % 5 + 5 * (y % 5) with
  | 0 => A.a00 | 1 => A.a10 | 2 => A.a20 | 3 => A.a30 | 4 => A.a40
  | 5 => A.a01 | 6 => A.a11 | 7 => A.a21 | 8 => A.a31 | 9 => A.a41
  | 10 => A.a02 | 11 => A.a12 | 12 => A.a22 | 13 => A.a32 | 14 => A.a42
  | 15 => A.a03 | 16 => A.a13 | 17 => A.a23 | 18 => A.a33 | 19 => A.a43
  | 20 => A.a04 | 21 => A.a14 | 22 => A.a24 | 23 => A.a34 | _ => A.a44

/-- The state array whose lane `A[x, y]` is `f x y`. -/
@[inline] def State.ofLanes (f : Nat → Nat → UInt64) : State :=
  ⟨f 0 0, f 1 0, f 2 0, f 3 0, f 4 0, f 0 1, f 1 1, f 2 1, f 3 1, f 4 1,
   f 0 2, f 1 2, f 2 2, f 3 2, f 4 2, f 0 3, f 1 3, f 2 3, f 3 3, f 4 3,
   f 0 4, f 1 4, f 2 4, f 3 4, f 4 4⟩

/-- The lane moved by `n` positions in the direction of growing `z`. -/
@[inline] def rot (lane : UInt64) (n : Nat) : UInt64 :=
  if n % 64 == 0 then lane else (lane <<< (n % 64).toUInt64) ||| (lane >>> (64 - n % 64).toUInt64)

/-- Algorithm 1, step 1. -/
@[inline] def C (A : State) (x : Nat) : UInt64 :=
  A.lane x 0 ^^^ A.lane x 1 ^^^ A.lane x 2 ^^^ A.lane x 3 ^^^ A.lane x 4

/-- Algorithm 1, step 2. -/
@[inline] def D (A : State) (x : Nat) : UInt64 := C A (x + 4) ^^^ rot (C A (x + 1)) 1

/-- Algorithm 1. -/
@[inline] def θ (A : State) : State := .ofLanes fun x y => A.lane x y ^^^ D A x

/-- Algorithm 2, steps 2 and 3, run for one lane: the offset `(t + 1)(t + 2)/2` of the `t`
    at which the walk `(x, y) ← (y, (2x + 3y) mod 5)` from `(1, 0)` reaches the lane, and 0
    for the lane `(0, 0)`, which the walk never reaches. -/
def offset (x y : Nat) : Nat := Id.run do
  let mut xy := (1, 0)
  for t in [0:24] do
    if xy == (x, y) then return (t + 1) * (t + 2) / 2
    xy := (xy.2, (2 * xy.1 + 3 * xy.2) % 5)
  return 0

/-- Table 2: the offsets that `offset` computes, as constants. -/
@[inline] def offsets (x y : Nat) : Nat :=
  match x % 5 + 5 * (y % 5) with
  | 0 => 0 | 1 => 1 | 2 => 190 | 3 => 28 | 4 => 91
  | 5 => 36 | 6 => 300 | 7 => 6 | 8 => 55 | 9 => 276
  | 10 => 3 | 11 => 10 | 12 => 171 | 13 => 153 | 14 => 231
  | 15 => 105 | 16 => 45 | 17 => 15 | 18 => 21 | 19 => 136
  | 20 => 210 | 21 => 66 | 22 => 253 | 23 => 120 | _ => 78

#guard (List.range 25).all fun i => offsets (i % 5) (i / 5) == offset (i % 5) (i / 5)

/-- Algorithm 2. -/
@[inline] def ρ (A : State) : State := .ofLanes fun x y => rot (A.lane x y) (offsets x y)

/-- Algorithm 3. -/
@[inline] def π (A : State) : State := .ofLanes fun x y => A.lane (x + 3 * y) x

/-- Algorithm 4. -/
@[inline] def χ (A : State) : State :=
  .ofLanes fun x y => A.lane x y ^^^ (~~~A.lane (x + 1) y &&& A.lane (x + 2) y)

/-- Algorithm 5. -/
def rc (t : Nat) : Bool := Id.run do
  if t % 255 == 0 then return true
  let mut R := #[true, false, false, false, false, false, false, false]
  for _ in [0:t % 255] do
    R := #[false] ++ R
    R := R.set! 0 (R[0]! ^^ R[8]!)
    R := R.set! 4 (R[4]! ^^ R[8]!)
    R := R.set! 5 (R[5]! ^^ R[8]!)
    R := R.set! 6 (R[6]! ^^ R[8]!)
    R := R.extract 0 8
  return R[0]!

/-- Algorithm 6, steps 2 and 3: the round constant of round `ir`. -/
def RC (ir : Nat) : UInt64 := Id.run do
  let mut RC : UInt64 := 0
  for j in [0:7] do
    if rc (j + 7 * ir) then RC := RC ||| ((1 : UInt64) <<< (2 ^ j - 1).toUInt64)
  return RC

/-- The round constants of the 24 rounds. -/
def roundConstants : Array UInt64 := (Array.range 24).map RC

/-- Algorithm 6. -/
@[inline] def ι (A : State) (ir : Nat) : State := { A with a00 := A.a00 ^^^ roundConstants[ir]! }

/-- §3.3: `Rnd(A, ir) = ι(χ(π(ρ(θ(A)))), ir)`. -/
def Rnd (A : State) (ir : Nat) : State := ι (χ (π (ρ (θ A)))) ir

/-- Algorithm 7 with `b = 1600` and `nr = 24`, on a state array: `ir` runs from 0 to 23. -/
def keccakP (A : State) : State := Id.run do
  let mut A := A
  for ir in [0:24] do
    A := Rnd A ir
  return A

/-- Eight bytes of `N` at `off` as a lane (§3.1.2 and Appendix B.1: a lane is its eight bytes
    read as a little-endian integer). -/
def laneAt (N : Bytes) (off : Nat) : UInt64 := Id.run do
  let mut lane : UInt64 := 0
  for j in [0:8] do
    lane := lane ||| (N[off + j]!.toUInt64 <<< (8 * j).toUInt64)
  return lane

/-- The bytes appended to a message of `m` bytes: the suffix bits of §6 followed by
    `pad10*1` (Algorithm 9), in the byte form of Appendix B.2, Table 6. `suffix` is 0x06 for
    the hash functions and 0x1F for the extendable-output functions. -/
def pad (suffix : UInt8) (r m : Nat) : Bytes := Id.run do
  let q := r - m % r
  let mut P : Bytes := ⟨Array.replicate q 0⟩
  P := P.set! 0 suffix
  P := P.set! (q - 1) (P[q - 1]! ||| 0x80)
  return P

/-- A sponge that has absorbed its input: the state `S`, the rate `r` in bytes and the number
    of bytes of `Trunc_r(S)` already given out. -/
structure Sponge where
  S : State
  r : Nat
  pos : Nat

/-- Absorb all complete rate blocks. The incremental caller retains any
    trailing bytes until the next chunk or final padding. -/
private def blocks (r : Nat) (initial : State) (P : Bytes) : State := Id.run do
  let mut S := initial
  for i in [0:P.size / r] do
    S := keccakP (.ofLanes fun x y =>
      if 8 * (x + 5 * y) < r then S.lane x y ^^^ laneAt P (i * r + 8 * (x + 5 * y)) else S.lane x y)
  return S

/-- Algorithm 8, steps 1 to 6, for `KECCAK[c]` on the message `M` followed by its suffix. -/
def absorb (c : Nat) (suffix : UInt8) (M : Bytes) : Sponge :=
  let r := (1600 - c) / 8
  ⟨blocks r {} (M ++ pad suffix r M.size), r, 0⟩

/-- Algorithm 8, steps 7 to 10: the next `d` bytes of output. Asking for output in several
    pieces gives the same bytes as asking for it at once. -/
def Sponge.squeeze (sponge : Sponge) (d : Nat) : Bytes × Sponge := Id.run do
  let mut S := sponge.S
  let mut pos := sponge.pos
  let mut Z := ByteArray.emptyWithCapacity d
  for _ in [0:d] do
    if pos == sponge.r then
      S := keccakP S
      pos := 0
    Z := Z.push (S.lane (pos / 8 % 5) (pos / 40) >>> (8 * (pos % 8)).toUInt64).toUInt8
    pos := pos + 1
  return (Z, { sponge with S, pos })

/-- §6.1. -/
def sha3_224 (M : Bytes) : Bytes := ((absorb 448 0x06 M).squeeze 28).1
def sha3_256 (M : Bytes) : Bytes := ((absorb 512 0x06 M).squeeze 32).1
def sha3_384 (M : Bytes) : Bytes := ((absorb 768 0x06 M).squeeze 48).1
def sha3_512 (M : Bytes) : Bytes := ((absorb 1024 0x06 M).squeeze 64).1

/-- §6.2, with the output length `d` in bytes. -/
def shake128 (M : Bytes) (d : Nat) : Bytes := ((absorb 256 0x1F M).squeeze d).1
def shake256 (M : Bytes) (d : Nat) : Bytes := ((absorb 512 0x1F M).squeeze d).1

/-- A SHAKE256 input prefix. Taking an output does not pad the prefix used
    by a subsequent update. The rate for capacity 512 is 136 bytes. -/
structure Shake256 where
  private mk ::
  private state : State
  private tail : Bytes

def Shake256.empty : Shake256 := ⟨{}, .empty⟩

def Shake256.update (s : Shake256) (chunk : Bytes) : Shake256 :=
  let data := s.tail ++ chunk
  let stop := data.size / 136 * 136
  ⟨blocks 136 s.state data, data.extract stop data.size⟩

def Shake256.finish (s : Shake256) (size : Nat) : Bytes :=
  let last := s.tail ++ pad 0x1F 136 s.tail.size
  (Sponge.squeeze ⟨blocks 136 s.state last, 136, 0⟩ size).1

end SafeVote.Sig.Keccak
