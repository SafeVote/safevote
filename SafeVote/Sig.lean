import SafeVote.Sig.Scheme
import SafeVote.Sig.Keccak
import SafeVote.Sig.Sha512
import SafeVote.Sig.MlDsa

/-!
# Signature verification

One entry, `verify`: a signature type, the bytes of a public key, of a message and of a
signature, and a context string for the types that have one. It accepts or refuses.

The verifiers behind it are tested code, not theorems. What is proved is how they are put
together: a type made of parts accepts only if each part accepts, and nothing of the wrong
length is accepted by such a type. See `docs/assurance.md`.
-/

namespace SafeVote.Sig

/-- ML-DSA with its context fixed (FIPS 204, Algorithm 3). -/
def mlDsa (p : MlDsa.Params) (ctx : Bytes) : Scheme where
  name := p.name
  keySize := MlDsa.publicKeyLength p
  signatureSize := MlDsa.signatureLength p
  verify pk M σ := MlDsa.Verify p pk M σ ctx

/-- A signature type. -/
inductive SigType where
  /-- ML-DSA in pure mode; `ctx` is its context string. -/
  | mlDsa (p : MlDsa.Params)

/-- Whether `signature` is a signature of type `type` on the message `M` under the public key
    `pk`, with the context `ctx`. A type without a context refuses every context but the empty
    one. -/
def verify (type : SigType) (pk M signature ctx : Bytes) : Bool :=
  match type with
  | .mlDsa p => MlDsa.Verify p pk M signature ctx

/-- A type whose keys and signatures have fixed lengths, as a scheme with its context fixed. -/
def SigType.scheme (type : SigType) (ctx : Bytes) : Option Scheme :=
  match type with
  | .mlDsa p => some (Sig.mlDsa p ctx)

/-- A scheme made from a type is the entry with the context fixed. -/
theorem verify_of_scheme {type : SigType} {ctx : Bytes} {scheme : Scheme}
    (made : type.scheme ctx = some scheme) (pk M signature : Bytes) :
    scheme.verify pk M signature = verify type pk M signature ctx := by
  cases type <;> simp only [SigType.scheme] at made
  case mlDsa p => cases made; rfl

end SafeVote.Sig
