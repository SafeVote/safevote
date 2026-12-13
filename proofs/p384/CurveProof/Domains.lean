import CurveProof.Affine
import CurveProof.P256Primes
import CurveProof.FieldPrime
import CurveProof.Primes
import CurveProof.P521Field
import CurveProof.P521Order

/-! The parameters in the verifier determine both the coefficient field and
the scalar field. Each concrete domain carries its own checked evidence. -/
namespace CurveProof
open SafeVote.Sig.Ecdsa (Curve P256 P384 P521)

structure Domain where
  c : Curve
  fieldPrime : Fact c.p.Prime
  scalarPrime : Fact c.n.Prime
  smooth : (Short.curve c).IsElliptic
  base : c.validPublicKey c.G = true

private def domain (c : Curve) (hp : c.p.Prime) (hn : c.n.Prime)
    (delta : (Short.curve c).Δ ≠ 0) (base : c.validPublicKey c.G = true) : Domain :=
  letI : Fact c.p.Prime := ⟨hp⟩
  ⟨c, ⟨hp⟩, ⟨hn⟩, ⟨isUnit_iff_ne_zero.mpr delta⟩, base⟩

def d256 : Domain :=
  domain P256 P256.p_prime P256.n_prime (by decide +kernel) (by decide +kernel)

def d384 : Domain :=
  domain P384 p_prime n_prime (by decide +kernel) (by decide +kernel)

def d521 : Domain :=
  domain P521 P521.p_prime P521.n_prime (by decide +kernel) (by decide +kernel)

end CurveProof
