import SafeVote.Sig.Scheme
import SafeVote.Sig.Keccak
import SafeVote.Sig.Sha512
import SafeVote.Sig.MlDsa
import SafeVote.Sig.SlhDsa
import SafeVote.Sig.Ecdsa
import SafeVote.Sig.Ed25519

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

/-- SLH-DSA with its context fixed (FIPS 205, Algorithm 24). -/
def slhDsa (p : SlhDsa.Params) (ctx : Bytes) : Scheme where
  name := p.name
  keySize := SlhDsa.publicKeyLength p
  signatureSize := SlhDsa.signatureLength p
  verify PK M SIG := SlhDsa.slh_verify p M SIG ctx PK

/-- ECDSA with the signature as fixed-width `r ‖ s` (FIPS 186-5, §6.4.2). It has no
    context. -/
def ecdsa (algorithm : Ecdsa.Algorithm) : Scheme where
  name := algorithm.name
  keySize := algorithm.curve.publicKeyLength
  signatureSize := algorithm.curve.fixedLength
  verify pk M signature :=
    Ecdsa.verifyBytes algorithm.curve algorithm.Hash algorithm.curve.decodeFixed pk M signature

/-- Ed25519 (RFC 8032, Section 5.1.7). It has no context. -/
def ed25519 : Scheme := ⟨"ed25519", 32, 64, Ed25519.verify⟩

/-- A signature type. -/
inductive SigType where
  /-- ML-DSA in pure mode; `ctx` is its context string. -/
  | mlDsa (p : MlDsa.Params)
  /-- SLH-DSA in pure mode; `ctx` is its context string. -/
  | slhDsa (p : SlhDsa.Params)
  /-- ECDSA, the signature as fixed-width `r ‖ s`; `ctx` must be empty. -/
  | ecdsa (algorithm : Ecdsa.Algorithm)
  /-- ECDSA, the signature as DER `Ecdsa-Sig-Value`; `ctx` must be empty. -/
  | ecdsaDer (algorithm : Ecdsa.Algorithm)
  /-- Ed25519; `ctx` must be empty. -/
  | ed25519

/-- Whether `signature` is a signature of type `type` on the message `M` under the public key
    `pk`, with the context `ctx`. A type without a context refuses every context but the empty
    one. -/
def verify (type : SigType) (pk M signature ctx : Bytes) : Bool :=
  match type with
  | .mlDsa p => MlDsa.Verify p pk M signature ctx
  | .slhDsa p => SlhDsa.slh_verify p M signature ctx pk
  | .ecdsa algorithm =>
    ctx.isEmpty &&
    Ecdsa.verifyBytes algorithm.curve algorithm.Hash algorithm.curve.decodeFixed pk M signature
  | .ecdsaDer algorithm =>
    ctx.isEmpty && Ecdsa.verifyBytes algorithm.curve algorithm.Hash Ecdsa.decodeDer pk M signature
  | .ed25519 => ctx.isEmpty && Ed25519.verify pk M signature

/-- A type whose keys and signatures have fixed lengths, as a scheme with its context fixed. -/
def SigType.scheme (type : SigType) (ctx : Bytes) : Option Scheme :=
  match type with
  | .mlDsa p => some (Sig.mlDsa p ctx)
  | .slhDsa p => some (Sig.slhDsa p ctx)
  | .ecdsa algorithm => if ctx.isEmpty then some (Sig.ecdsa algorithm) else none
  | .ed25519 => if ctx.isEmpty then some Sig.ed25519 else none
  | .ecdsaDer _ => none

/-- A scheme made from a type is the entry with the context fixed. -/
theorem verify_of_scheme {type : SigType} {ctx : Bytes} {scheme : Scheme}
    (made : type.scheme ctx = some scheme) (pk M signature : Bytes) :
    scheme.verify pk M signature = verify type pk M signature ctx := by
  cases type <;> simp only [SigType.scheme] at made
  case mlDsa p => cases made; rfl
  case slhDsa p => cases made; rfl
  case ecdsa algorithm =>
    split at made
    · next empty => cases made; simp [verify, Sig.ecdsa, empty]
    · cases made
  case ed25519 =>
    split at made
    · next empty => cases made; simp [verify, Sig.ed25519, empty]
    · cases made
  all_goals cases made

end SafeVote.Sig
