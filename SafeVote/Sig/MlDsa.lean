import SafeVote.Sig.Keccak

/-!
# ML-DSA signature verification

FIPS 204 (August 2024): `ML-DSA.Verify` in pure mode with a context string, for ML-DSA-44,
ML-DSA-65 and ML-DSA-87. Functions carry the names and algorithm numbers of the standard.
See MlVerdict.lean for the byte-level acceptance and refusal theorems.
-/

namespace SafeVote.Sig.MlDsa

abbrev Bytes := ByteArray

/-- A polynomial of `R_q` or an element of `T_q`: its 256 coefficients, each in `[0, q)`. A
    difference `a − b` modulo `q` is computed as `(a + q − b) % q`, within the natural
    numbers. -/
abbrev Poly := Array Nat

/-- A polynomial of `R`: its 256 integer coefficients. -/
abbrev IntPoly := Array Int

/-- §4, Table 1: the name of a parameter set and the parameters that verification uses.
    `lambda` is the standard's `λ`. -/
structure Params where
  name : String
  τ : Nat
  lambda : Nat
  γ1 : Nat
  γ2 : Nat
  k : Nat
  ℓ : Nat
  β : Nat
  ω : Nat

/-- §4, Table 1: the modulus `q` and the number `d` of bits dropped from `t`. -/
def q : Nat := 8380417
def d : Nat := 13

/-- §4, Table 1: ML-DSA-44, ML-DSA-65 and ML-DSA-87. -/
def mlDsa44 : Params :=
  { name := "ml-dsa-44",
    τ := 39, lambda := 128, γ1 := 2 ^ 17, γ2 := (q - 1) / 88, k := 4, ℓ := 4, β := 78, ω := 80 }
def mlDsa65 : Params :=
  { name := "ml-dsa-65",
    τ := 49, lambda := 192, γ1 := 2 ^ 19, γ2 := (q - 1) / 32, k := 6, ℓ := 5, β := 196, ω := 55 }
def mlDsa87 : Params :=
  { name := "ml-dsa-87",
    τ := 60, lambda := 256, γ1 := 2 ^ 19, γ2 := (q - 1) / 32, k := 8, ℓ := 7, β := 120, ω := 75 }

/-- §2.3: the number of digits of the positive integer `a` in base 2. -/
def bitlen (a : Nat) : Nat := Nat.log2 a + 1

/-- §2.3: `m mod± α`, the integer congruent to `m` modulo `α` with `−⌈α/2⌉ < m' ≤ ⌊α/2⌋`. -/
def modPm (m : Int) (α : Nat) : Int :=
  let m' := m % α
  if m' > α / 2 then m' - α else m'

/-- §2.3: the infinity norm of an integer or of an element of `ℤ_q`. -/
def infinityNorm (w : Int) : Nat := (modPm w q).natAbs

/-- §3.7: `H(str, ℓ) = SHAKE256(str, 8ℓ)`. -/
def H (str : Bytes) (ℓ : Nat) : Bytes := Keccak.shake256 str ℓ

/-- §3.7: `H.Init` then `H.Absorb(ctx, str)`. `H.Squeeze(ctx, ℓ)` is `ctx.squeeze ℓ`. -/
def H.absorb (str : Bytes) : Keccak.Sponge := Keccak.absorb 512 0x1F str

/-- §3.7: `G.Init` then `G.Absorb(ctx, str)`. `G.Squeeze(ctx, ℓ)` is `ctx.squeeze ℓ`. -/
def G.absorb (str : Bytes) : Keccak.Sponge := Keccak.absorb 256 0x1F str

/-- Algorithm 9. -/
def IntegerToBits (x α : Nat) : Array Nat := Id.run do
  let mut x' := x
  let mut y := Array.emptyWithCapacity α
  for _ in [0:α] do
    y := y.push (x' % 2)
    x' := x' / 2
  return y

/-- Algorithm 10. -/
def BitsToInteger (y : Array Nat) (α : Nat) : Nat := Id.run do
  let mut x := 0
  for i in [1:α + 1] do
    x := 2 * x + y[α - i]!
  return x

/-- Algorithm 11. -/
def IntegerToBytes (x α : Nat) : Bytes := Id.run do
  let mut x' := x
  let mut y := ByteArray.emptyWithCapacity α
  for _ in [0:α] do
    y := y.push (x' % 256).toUInt8
    x' := x' / 256
  return y

/-- Algorithm 12. -/
def BitsToBytes (y : Array Nat) : Bytes := Id.run do
  let mut z : Bytes := ⟨Array.replicate ((y.size + 7) / 8) 0⟩
  for i in [0:y.size] do
    z := z.set! (i / 8) (z[i / 8]! + (y[i]! * 2 ^ (i % 8)).toUInt8)
  return z

/-- Algorithm 13. -/
def BytesToBits (z : Bytes) : Array Nat := Id.run do
  let mut y := Array.emptyWithCapacity (8 * z.size)
  for i in [0:z.size] do
    let mut z' := z[i]!.toNat
    for _ in [0:8] do
      y := y.push (z' % 2)
      z' := z' / 2
  return y

/-- Algorithm 14. -/
def CoeffFromThreeBytes (b0 b1 b2 : UInt8) : Option Nat :=
  let b2' := if b2 > 127 then b2 - 128 else b2
  let z := 2 ^ 16 * b2'.toNat + 2 ^ 8 * b1.toNat + b0.toNat
  if z < q then some z else none

/-- Algorithm 16. -/
def SimpleBitPack (w : Poly) (b : Nat) : Bytes := Id.run do
  let mut z := #[]
  for i in [0:256] do
    z := z ++ IntegerToBits w[i]! (bitlen b)
  return BitsToBytes z

/-- Algorithm 18. -/
def SimpleBitUnpack (v : Bytes) (b : Nat) : Poly := Id.run do
  let c := bitlen b
  let z := BytesToBits v
  let mut w : Poly := Array.emptyWithCapacity 256
  for i in [0:256] do
    w := w.push (BitsToInteger (z.extract (i * c) (i * c + c)) c)
  return w

/-- Algorithm 19. -/
def BitUnpack (v : Bytes) (a b : Nat) : IntPoly := Id.run do
  let c := bitlen (a + b)
  let z := BytesToBits v
  let mut w : IntPoly := Array.emptyWithCapacity 256
  for i in [0:256] do
    w := w.push ((b : Int) - BitsToInteger (z.extract (i * c) (i * c + c)) c)
  return w

/-- Algorithm 21. `none` is the standard's `⊥`. The `while Index < y[ω + i]` of line 7 moves
    `Index` up by one each time, so it is written as a `for` over the same values. -/
def HintBitUnpack (p : Params) (y : Bytes) : Option (Array Poly) := Id.run do
  let mut h : Array Poly := Array.replicate p.k (Array.replicate 256 0)
  let mut Index := 0
  for i in [0:p.k] do
    if y[p.ω + i]!.toNat < Index || y[p.ω + i]!.toNat > p.ω then return none
    let First := Index
    for _ in [First:y[p.ω + i]!.toNat] do
      if Index > First then
        if y[Index - 1]! ≥ y[Index]! then return none
      h := h.modify i (·.set! y[Index]!.toNat 1)
      Index := Index + 1
  for i in [Index:p.ω] do
    if y[i]! != 0 then return none
  return some h

/-- Algorithm 23. -/
def pkDecode (p : Params) (pk : Bytes) : Bytes × Array Poly := Id.run do
  let width := 32 * (bitlen (q - 1) - d)
  let ρ := pk.extract 0 32
  let mut t1 := #[]
  for i in [0:p.k] do
    let z := pk.extract (32 + width * i) (32 + width * (i + 1))
    t1 := t1.push (SimpleBitUnpack z (2 ^ (bitlen (q - 1) - d) - 1))
  return (ρ, t1)

/-- Algorithm 27. The hint is `none` where the standard returns `⊥`. -/
def sigDecode (p : Params) (σ : Bytes) : Bytes × Array IntPoly × Option (Array Poly) := Id.run do
  let width := 32 * (1 + bitlen (p.γ1 - 1))
  let cTilde := σ.extract 0 (p.lambda / 4)
  let mut z := #[]
  for i in [0:p.ℓ] do
    let x := σ.extract (p.lambda / 4 + width * i) (p.lambda / 4 + width * (i + 1))
    z := z.push (BitUnpack x (p.γ1 - 1) p.γ1)
  let y := σ.extract (p.lambda / 4 + width * p.ℓ) (p.lambda / 4 + width * p.ℓ + p.ω + p.k)
  return (cTilde, z, HintBitUnpack p y)

/-- Algorithm 28. -/
def w1Encode (p : Params) (w1 : Array Poly) : Bytes := Id.run do
  let mut w1Tilde := ByteArray.empty
  for i in [0:p.k] do
    w1Tilde := w1Tilde ++ SimpleBitPack w1[i]! ((q - 1) / (2 * p.γ2) - 1)
  return w1Tilde

/-- Algorithm 29. `none` when the `while` loop of line 8 would run more than the 121 times
    that Appendix C, Table 3 allows an implementation to set as its limit. -/
def SampleInBall (p : Params) (ρ : Bytes) : Option IntPoly := Id.run do
  let mut c : IntPoly := Array.replicate 256 0
  let mut ctx := H.absorb ρ
  let (s, afterSigns) := ctx.squeeze 8
  ctx := afterSigns
  let h := BytesToBits s
  for i in [256 - p.τ:256] do
    let (first, next) := ctx.squeeze 1
    ctx := next
    let mut j := first[0]!.toNat
    for _ in [0:121] do
      if j > i then
        let (again, next) := ctx.squeeze 1
        ctx := next
        j := again[0]!.toNat
    if j > i then return none
    c := c.set! i c[j]!
    c := c.set! j (if h[i + p.τ - 256]! == 1 then -1 else 1)
  return some c

/-- The reference draw from the SHAKE128 stream in Algorithm 30. -/
def coefficientDraw (s : Keccak.Sponge) : Option Nat × Keccak.Sponge :=
  let (bytes, next) := s.squeeze 3
  (CoeffFromThreeBytes bytes[0]! bytes[1]! bytes[2]!, next)

/-- Read one byte with the same permutation boundary as Sponge.squeeze. -/
@[inline] private def nextByte (s : Keccak.Sponge) : UInt8 × Keccak.Sponge :=
  let read := fun (state : Keccak.State) (pos : Nat) =>
    ((state.lane (pos / 8 % 5) (pos / 40) >>> (8 * (pos % 8)).toUInt64).toUInt8,
      {s with S := state, pos := pos + 1})
  if s.pos == s.r then read (Keccak.keccakP s.S) 0 else read s.S s.pos

private def directDraw (s : Keccak.Sponge) : Option Nat × Keccak.Sponge :=
  let (b₀, s₁) := nextByte s
  let (b₁, s₂) := nextByte s₁
  let (b₂, s₃) := nextByte s₂
  (CoeffFromThreeBytes b₀ b₁ b₂, s₃)

private abbrev Cursor := Keccak.State × Nat × Bytes

private noncomputable def emit (rate _ : Nat) (c : Cursor) : Id (ForInStep Cursor) :=
  let put := fun (state : Keccak.State) (pos : Nat) =>
    ForInStep.yield (state, pos+1,
      c.2.2.push (state.lane (pos / 8 % 5) (pos / 40) >>> (8 * (pos % 8)).toUInt64).toUInt8)
  if c.2.1 == rate then put (Keccak.keccakP c.1) 0 else put c.1 c.2.1

private theorem emit_eq (s : Keccak.Sponge) (n : Nat) (buf : Bytes) :
    emit s.r n (s.S, s.pos, buf) =
      .yield ((nextByte s).2.S, (nextByte s).2.pos, buf.push (nextByte s).1) := by
  unfold emit nextByte
  dsimp only
  split <;> rfl

private theorem nextByte_rate (s : Keccak.Sponge) : (nextByte s).2.r = s.r := by
  unfold nextByte
  split <;> rfl

@[csimp] theorem coefficientDraw_eq : coefficientDraw = directDraw := by
  funext s
  let one := nextByte s
  let two := nextByte one.2
  let three := nextByte two.2
  have first := emit_eq s 0 (ByteArray.emptyWithCapacity 3)
  have second := emit_eq one.2 1 ((ByteArray.emptyWithCapacity 3).push one.1)
  have third := emit_eq two.2 2 (((ByteArray.emptyWithCapacity 3).push one.1).push two.1)
  have r₁ : one.2.r = s.r := nextByte_rate s
  have r₂ : two.2.r = s.r := (nextByte_rate one.2).trans r₁
  have r₃ : three.2.r = s.r := (nextByte_rate two.2).trans r₂
  rw [r₁] at second
  rw [r₂] at third
  dsimp only [one] at second
  dsimp only [two, one] at third
  change (let out := (forIn [:3] (s.S, s.pos, ByteArray.emptyWithCapacity 3) (emit s.r) : Id Cursor).run
          (CoeffFromThreeBytes out.2.2[0]! out.2.2[1]! out.2.2[2]!, ⟨out.1, s.r, out.2.1⟩)) =
    (CoeffFromThreeBytes one.1 two.1 three.1, three.2)
  rw [Std.Legacy.Range.forIn_eq_forIn_range']
  have steps : List.range' ([:3] : Std.Legacy.Range).start [:3].size [:3].step = [0,1,2] := by decide
  rw [steps]
  simp only [List.forIn_cons, first, second, third, List.forIn_nil, bind, pure, Id.run]
  change (_, (⟨three.2.S, s.r, three.2.pos⟩ : Keccak.Sponge)) = _
  rw [← r₃]
  rfl

/-- Algorithm 30. `none` when 256 coefficients have not been found in the 298 iterations
    that Appendix C, Table 3 allows an implementation to set as its limit. -/
def RejNTTPoly (ρ : Bytes) : Option Poly := Id.run do
  let mut j := 0
  let mut ctx := G.absorb ρ
  let mut a : Poly := Array.replicate 256 0
  for _ in [0:298] do
    if j < 256 then
      let (candidate, next) := coefficientDraw ctx
      ctx := next
      if let some coefficient := candidate then
        a := a.set! j coefficient
        j := j + 1
  return if j == 256 then some a else none

/-- Algorithm 32: `Â[r][s]`. `none` when `RejNTTPoly` gives up. -/
def ExpandA (p : Params) (ρ : Bytes) : Option (Array (Array Poly)) := Id.run do
  let mut A := #[]
  for r in [0:p.k] do
    let mut row := #[]
    for s in [0:p.ℓ] do
      let ρ' := ρ ++ IntegerToBytes s 1 ++ IntegerToBytes r 1
      let some a := RejNTTPoly ρ' | return none
      row := row.push a
    A := A.push row
  return some A

/-- Algorithm 36. -/
def Decompose (p : Params) (r : Nat) : Int × Int :=
  let rPlus : Int := r % q
  let r0 := modPm rPlus (2 * p.γ2)
  if rPlus - r0 == q - 1 then (0, r0 - 1) else ((rPlus - r0) / (2 * p.γ2), r0)

/-- Algorithm 40. -/
def UseHint (p : Params) (h r : Nat) : Nat :=
  let m : Int := (q - 1) / (2 * p.γ2)
  let (r1, r0) := Decompose p r
  if h == 1 && r0 > 0 then ((r1 + 1) % m).toNat
  else if h == 1 && r0 ≤ 0 then ((r1 - 1) % m).toNat
  else r1.toNat

/-- Appendix B: `zetas[k] = ζ^BitRev8(k) mod q`, copied by script from the text of the
    standard. -/
def zetas : Array Nat := #[
  0, 4808194, 3765607, 3761513, 5178923, 5496691, 5234739, 5178987,
  7778734, 3542485, 2682288, 2129892, 3764867, 7375178, 557458, 7159240,
  5010068, 4317364, 2663378, 6705802, 4855975, 7946292, 676590, 7044481,
  5152541, 1714295, 2453983, 1460718, 7737789, 4795319, 2815639, 2283733,
  3602218, 3182878, 2740543, 4793971, 5269599, 2101410, 3704823, 1159875,
  394148, 928749, 1095468, 4874037, 2071829, 4361428, 3241972, 2156050,
  3415069, 1759347, 7562881, 4805951, 3756790, 6444618, 6663429, 4430364,
  5483103, 3192354, 556856, 3870317, 2917338, 1853806, 3345963, 1858416,
  3073009, 1277625, 5744944, 3852015, 4183372, 5157610, 5258977, 8106357,
  2508980, 2028118, 1937570, 4564692, 2811291, 5396636, 7270901, 4158088,
  1528066, 482649, 1148858, 5418153, 7814814, 169688, 2462444, 5046034,
  4213992, 4892034, 1987814, 5183169, 1736313, 235407, 5130263, 3258457,
  5801164, 1787943, 5989328, 6125690, 3482206, 4197502, 7080401, 6018354,
  7062739, 2461387, 3035980, 621164, 3901472, 7153756, 2925816, 3374250,
  1356448, 5604662, 2683270, 5601629, 4912752, 2312838, 7727142, 7921254,
  348812, 8052569, 1011223, 6026202, 4561790, 6458164, 6143691, 1744507,
  1753, 6444997, 5720892, 6924527, 2660408, 6600190, 8321269, 2772600,
  1182243, 87208, 636927, 4415111, 4423672, 6084020, 5095502, 4663471,
  8352605, 822541, 1009365, 5926272, 6400920, 1596822, 4423473, 4620952,
  6695264, 4969849, 2678278, 4611469, 4829411, 635956, 8129971, 5925040,
  4234153, 6607829, 2192938, 6653329, 2387513, 4768667, 8111961, 5199961,
  3747250, 2296099, 1239911, 4541938, 3195676, 2642980, 1254190, 8368000,
  2998219, 141835, 8291116, 2513018, 7025525, 613238, 7070156, 6161950,
  7921677, 6458423, 4040196, 4908348, 2039144, 6500539, 7561656, 6201452,
  6757063, 2105286, 6006015, 6346610, 586241, 7200804, 527981, 5637006,
  6903432, 1994046, 2491325, 6987258, 507927, 7192532, 7655613, 6545891,
  5346675, 8041997, 2647994, 3009748, 5767564, 4148469, 749577, 4357667,
  3980599, 2569011, 6764887, 1723229, 1665318, 2028038, 1163598, 5011144,
  3994671, 8368538, 7009900, 3020393, 3363542, 214880, 545376, 7609976,
  3105558, 7277073, 508145, 7826699, 860144, 3430436, 140244, 6866265,
  6195333, 3123762, 2358373, 6187330, 5365997, 6663603, 2926054, 7987710,
  8077412, 3531229, 4405932, 4606686, 1900052, 7598542, 1054478, 7648983]

/-- Algorithm 43. -/
def BitRev8 (m : Nat) : Nat :=
  let b := IntegerToBits m 8
  BitsToInteger ((Array.range 8).map fun i => b[7 - i]!) 8

-- The table holds the powers of `ζ = 1753` that §7.5 says it holds.
#guard (List.range 256).all fun k => k == 0 || zetas[k]! == 1753 ^ BitRev8 k % q

/-- Algorithm 41. Its `while len ≥ 1` runs with `len = 128, 64, …, 1` and its
    `while start < 256` with `start = 0, 2 len, 4 len, …`; both are written as `for`. -/
def NTT (w : Poly) : Poly := Id.run do
  let mut w := w
  let mut m := 0
  for len in [128, 64, 32, 16, 8, 4, 2, 1] do
    for block in [0:256 / (2 * len)] do
      let start := 2 * len * block
      m := m + 1
      let z := zetas[m]!
      for j in [start:start + len] do
        let t := (z * w[j + len]!) % q
        w := w.set! (j + len) ((w[j]! + q - t) % q)
        w := w.set! j ((w[j]! + t) % q)
  return w

/-- Algorithm 42. Its `while len < 256` runs with `len = 1, 2, …, 128`. -/
def NTT_inverse (w : Poly) : Poly := Id.run do
  let mut w := w
  let mut m := 256
  for len in [1, 2, 4, 8, 16, 32, 64, 128] do
    for block in [0:256 / (2 * len)] do
      let start := 2 * len * block
      m := m - 1
      let z := q - zetas[m]!
      for j in [start:start + len] do
        let t := w[j]!
        w := w.set! j ((t + w[j + len]!) % q)
        w := w.set! (j + len) ((t + q - w[j + len]!) % q)
        w := w.set! (j + len) ((z * w[j + len]!) % q)
  let f := 8347681
  for j in [0:256] do
    w := w.set! j ((f * w[j]!) % q)
  return w

/-- Algorithm 44. -/
def AddNTT (a b : Poly) : Poly := (Array.range 256).map fun i => (a[i]! + b[i]!) % q

/-- Algorithm 45. -/
def MultiplyNTT (a b : Poly) : Poly := (Array.range 256).map fun i => (a[i]! * b[i]!) % q

/-- The difference of two elements of `T_q`, coefficient by coefficient. -/
def SubtractNTT (a b : Poly) : Poly := (Array.range 256).map fun i => (a[i]! + q - b[i]!) % q

/-- Algorithm 47. -/
def ScalarVectorNTT (c : Poly) (v : Array Poly) : Array Poly := v.map (MultiplyNTT c)

/-- One matrix entry's contribution to a row accumulator in Algorithm 48. -/
def addProductNTT (acc a b : Poly) : Poly := AddNTT acc (MultiplyNTT a b)

private def fusedAddProductNTT (acc a b : Poly) : Poly :=
  (Array.range 256).map fun i => (acc[i]! + (a[i]! * b[i]!) % q) % q

@[csimp] theorem addProductNTT_eq : addProductNTT = fusedAddProductNTT := by
  funext acc a b
  unfold addProductNTT AddNTT MultiplyNTT fusedAddProductNTT
  apply Array.ext
  · simp
  · intro i left right
    simp only [Array.getElem_map, Array.getElem_range]
    rw [getElem!_pos (Array.map _ (Array.range 256)) i (by simpa using left)]
    simp

/-- Algorithm 48. -/
def MatrixVectorNTT (M : Array (Array Poly)) (v : Array Poly) : Array Poly :=
  M.map fun row => Id.run do
    let mut w : Poly := Array.replicate 256 0
    for j in [0:v.size] do
      w := addProductNTT w row[j]! v[j]!
    return w

/-- The polynomial of `R_q` that a polynomial with integer coefficients stands for. -/
def modQ (w : IntPoly) : Poly := w.map fun (coefficient : Int) => (coefficient % (q : Int)).toNat

/-- The lengths of §4, Table 2, as Algorithms 3 and 8 write them. -/
def publicKeyLength (p : Params) : Nat := 32 + 32 * p.k * (bitlen (q - 1) - d)
def signatureLength (p : Params) : Nat :=
  p.lambda / 4 + p.ℓ * 32 * (1 + bitlen (p.γ1 - 1)) + p.ω + p.k

-- §4, Table 2: the sizes of a public key and of a signature in bytes.
#guard [(mlDsa44, 1312, 2420), (mlDsa65, 1952, 3309), (mlDsa87, 2592, 4627)].all
  fun (p, pk, sig) => publicKeyLength p == pk && signatureLength p == sig

/-- Algorithm 8, with the standard's line numbers. A public key or a signature of another
    length than the standard gives it is refused first (§3.6.2). -/
def Verify_internal (p : Params) (pk M' σ : Bytes) : Bool := Id.run do
  unless pk.size == publicKeyLength p && σ.size == signatureLength p do return false
  let (ρ, t1) := pkDecode p pk                                              -- 1
  let (cTilde, z, hint) := sigDecode p σ                                    -- 2
  let some h := hint | return false                                         -- 3
  let some A := ExpandA p ρ | return false                                  -- 5
  let tr := H pk 64                                                         -- 6
  let μ := H (tr ++ M') 64                                                  -- 7
  let some c := SampleInBall p cTilde | return false                        -- 8
  let Az := MatrixVectorNTT A (z.map fun zi => NTT (modQ zi))               -- 9
  let ct1 := ScalarVectorNTT (NTT (modQ c)) (t1.map fun t => NTT (t.map (· * 2 ^ d % q)))
  let w'Approx := (Array.range p.k).map fun i => NTT_inverse (SubtractNTT Az[i]! ct1[i]!)
  let w1' := (Array.range p.k).map fun i =>                                 -- 10
    (Array.range 256).map fun j => UseHint p h[i]![j]! w'Approx[i]![j]!
  let cTilde' := H (μ ++ w1Encode p w1') (p.lambda / 4)                     -- 12
  return z.all (·.all (infinityNorm · < p.γ1 - p.β)) && cTilde == cTilde'   -- 13

/-- Algorithm 3. A context string of more than 255 bytes is refused. -/
def Verify (p : Params) (pk M σ ctx : Bytes) : Bool :=
  if ctx.size > 255 then false
  else Verify_internal p pk (IntegerToBytes 0 1 ++ IntegerToBytes ctx.size 1 ++ ctx ++ M) σ

end SafeVote.Sig.MlDsa
