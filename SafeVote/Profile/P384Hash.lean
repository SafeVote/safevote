import SafeVote.Profile.P384

/-! RFC 9380 §8.3, P384_XMD:SHA-384_SSWU_RO_ for public data. Callers supply
their own domain separation tag. This profile supports 1 through 255 octets. -/
namespace SafeVote.Profile.P384
open Sig.Ecdsa (Point)

private abbrev params := Sig.Ecdsa.P384

/-- §5.3.1: expand to exactly 144 octets (three SHA-384 outputs). -/
private def uniformBytes (dst msg : Bytes) : Option Bytes := do
  guard (!dst.isEmpty && dst.size ≤ 255)
  let tag := dst.push dst.size.toUInt8
  let b0 := Sig.Sha512.sha384 (zeros 128 ++ msg ++ (fixed 2 144).push 0 ++ tag)
  let b1 := Sig.Sha512.sha384 (b0.push 1 ++ tag)
  let next (previous : Bytes) (i : UInt8) : Bytes :=
    let mixed : Bytes := ⟨b0.data.zipWith (· ^^^ ·) previous.data⟩
    Sig.Sha512.sha384 (mixed.push i ++ tag)
  let b2 := next b1 2
  return b1 ++ b2 ++ next b2 3

/-- §5.2 with count 2, extension degree 1 and L=72. -/
def hashToField (dst msg : Bytes) : Option (Nat × Nat) := do
  let bytes ← uniformBytes dst msg
  return (num (bytes.extract 0 72) % params.p, num (bytes.extract 72 144) % params.p)

private def ordinate (x : Nat) : Option Nat := do
  let rhs := (x^3 + params.a*x + params.b) % params.p
  let y := Nat.powMod rhs ((params.p + 1) / 4) params.p
  guard (y*y % params.p == rhs)
  return y

/-- §6.6.2 with Z=-12. The input is a canonical field element. The ordinary
first x-coordinate is -B(1+d)/(Ad), where d=(Zu²)²+Zu². The exceptional
denominator uses B/(ZA). The map branches only on public inputs. -/
def mapToCurve (u : Nat) : Option Point := do
  let p := params.p
  guard (u < p)
  let z := p - 12
  let t := z * u^2 % p
  let d := (t^2 + t) % p
  let (numerator, denominator) :=
    if d == 0 then (params.b, z * params.a % p)
    else (params.b * (1 + d), (p - params.a) * d % p)
  let inv ← Sig.Ecdsa.inverse denominator p
  let x1 := numerator * inv % p
  let (x, y) ← match ordinate x1 with
    | some y => some (x1,y)
    | none => do
      let x2 := t * x1 % p
      let y ← ordinate x2
      pure (x2,y)
  return .affine x (if u % 2 == y % 2 then y else (p-y) % p)

/-- §3 random-oracle encoding. The P-384 effective cofactor is one. -/
def hashToCurve (dst msg : Bytes) : Option Point := do
  let (u0,u1) ← hashToField dst msg
  let q0 ← mapToCurve u0
  let q1 ← mapToCurve u1
  return suite.mul q0 q1

end SafeVote.Profile.P384
