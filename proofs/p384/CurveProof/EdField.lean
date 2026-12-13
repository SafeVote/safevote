import Mathlib.Algebra.Field.ZMod
import Mathlib.FieldTheory.Finite.Basic
import Mathlib.Tactic.FieldSimp
import Mathlib.Tactic.Ring
import CurveProof.EdPrimes

/-! Affine twisted Edwards coordinates for Ed25519, with the parameters
taken directly from the executable verifier. -/
namespace CurveProof.Ed
open SafeVote.Sig.Ed25519

abbrev F := ZMod p
instance : Fact p.Prime := ⟨p_prime⟩

def D : F := (d : F)

def On (x y : F) : Prop := y^2 - x^2 = 1 + D*x^2*y^2

def addX (x y u v : F) : F := (x*v + y*u) / (1 + D*x*y*u*v)
def addY (x y u v : F) : F := (y*v + x*u) / (1 - D*x*y*u*v)

def lift (x y : F) : Point := ⟨x.val, y.val, 1, (x.val * y.val % p : Nat)⟩

end CurveProof.Ed
