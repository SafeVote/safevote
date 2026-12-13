import SafeVote.Sig.Scheme
import SafeVote.Sig.Keccak
import SafeVote.Sig.Sha512
import SafeVote.Sig.MlDsa
import SafeVote.Sig.SlhDsa
import SafeVote.Sig.Ecdsa
import SafeVote.Sig.Ed25519
import SafeVote.Sig.Composite

/-!
# Signature verification

One entry, `verify`: a signature type, the bytes of a public key, of a message and of a
signature, and a context string for the types that have one. It accepts or refuses.

For the registered profiles, the verdict proofs connect acceptance and refusal to
the corresponding reference procedures. A composite requires every component to
accept. See `docs/spec/signature-proof-coverage.md` for the named results, replay
commands and assumptions. Signature unforgeability is a separate security property.

Every type takes exactly one encoding of a signature. Where two encodings of an ECDSA
signature are in use, each is its own type, and a caller names the one its bytes are in:

* `ecdsa` and `composite` take the fixed-width `r ‖ s`. This is what the Web Cryptography
  API produces and what a SafeVote record carries.
* `ecdsaDer` and `compositeDer` take the DER `Ecdsa-Sig-Value`. This is what X.509, OpenSSL
  by default and RFC 10073 use.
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
  /-- Composite ML-DSA with ECDSA in the form a record carries: the ECDSA signature as
      fixed-width `r ‖ s`; `ctx` is the application context of RFC 10073. -/
  | composite (algorithm : Composite.Algorithm)
  /-- Composite ML-DSA with ECDSA in the bytes of RFC 10073: the ECDSA signature as DER
      `Ecdsa-Sig-Value`; `ctx` is the application context. -/
  | compositeDer (algorithm : Composite.Algorithm)
  /-- `composite` followed by an SLH-DSA part that signs the same message representative
      under its own context `slhCtx`; `ctx` is the application context of the composite. -/
  | compositeSlhDsa (algorithm : Composite.Algorithm) (p : SlhDsa.Params) (slhCtx : Bytes)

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
  | .composite algorithm => Composite.VerifyFixed algorithm [] pk M signature ctx
  | .compositeDer algorithm => Composite.Verify algorithm pk M signature ctx
  | .compositeSlhDsa algorithm p slhCtx =>
    Composite.VerifyFixed algorithm [slhDsa p slhCtx] pk M signature ctx

/-- A type whose keys and signatures have fixed lengths, as a scheme with its context fixed.
    The two DER types have none: a DER signature varies in length. -/
def SigType.scheme (type : SigType) (ctx : Bytes) : Option Scheme :=
  match type with
  | .mlDsa p => some (Sig.mlDsa p ctx)
  | .slhDsa p => some (Sig.slhDsa p ctx)
  | .ecdsa algorithm => if ctx.isEmpty then some (Sig.ecdsa algorithm) else none
  | .ed25519 => if ctx.isEmpty then some Sig.ed25519 else none
  | .composite algorithm =>
    let parts := Scheme.all [Composite.mldsa algorithm, Composite.trad algorithm]
    some { parts with verify := fun pk M s => Composite.VerifyFixed algorithm [] pk M s ctx }
  | .compositeSlhDsa algorithm p slhCtx =>
    let further := [Sig.slhDsa p slhCtx]
    let parts := Scheme.all (Composite.mldsa algorithm :: Composite.trad algorithm :: further)
    some { parts with verify := fun pk M s => Composite.VerifyFixed algorithm further pk M s ctx }
  | .ecdsaDer _ | .compositeDer _ => none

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
  case composite algorithm => cases made; rfl
  case compositeSlhDsa algorithm p slhCtx => cases made; rfl
  all_goals cases made

/-- The record's composite is accepted only if key and signature have exactly the lengths of
    its parts: for ML-DSA-65 with ECDSA P-384, 2,049 and 3,405 bytes. -/
theorem size_of_composite {algorithm : Composite.Algorithm} {pk M signature ctx : Bytes}
    (accepted : verify (.composite algorithm) pk M signature ctx = true) :
    pk.size = MlDsa.publicKeyLength algorithm.MLDSA + algorithm.Trad.curve.publicKeyLength ∧
    signature.size = MlDsa.signatureLength algorithm.MLDSA + algorithm.Trad.curve.fixedLength := by
  simp only [verify, Composite.VerifyFixed, Bool.and_eq_true] at accepted
  have sizes := size_of_all accepted.2
  simpa [Scheme.all, Composite.mldsa, Composite.trad] using sizes

/-- The three-part type is accepted only if key and signature have exactly the lengths of its
    parts: with SLH-DSA-SHA2-192s as the third, 2,097 and 19,629 bytes. -/
theorem size_of_compositeSlhDsa {algorithm : Composite.Algorithm} {p : SlhDsa.Params}
    {slhCtx pk M signature ctx : Bytes}
    (accepted : verify (.compositeSlhDsa algorithm p slhCtx) pk M signature ctx = true) :
    pk.size = MlDsa.publicKeyLength algorithm.MLDSA + algorithm.Trad.curve.publicKeyLength +
      SlhDsa.publicKeyLength p ∧
    signature.size = MlDsa.signatureLength algorithm.MLDSA + algorithm.Trad.curve.fixedLength +
      SlhDsa.signatureLength p := by
  simp only [verify, Composite.VerifyFixed, Bool.and_eq_true] at accepted
  have sizes := size_of_all accepted.2
  simpa [Scheme.all, Composite.mldsa, Composite.trad, Sig.slhDsa, Nat.add_assoc] using sizes

/-- The three-part type is accepted only if each of its three parts accepts the message
    representative of the composite under its slice of the key and its slice of the signature.
    The third part is SLH-DSA under its own context. -/
theorem parts_of_compositeSlhDsa {algorithm : Composite.Algorithm} {p : SlhDsa.Params}
    {slhCtx pk M signature ctx : Bytes}
    (accepted : verify (.compositeSlhDsa algorithm p slhCtx) pk M signature ctx = true)
    {part : Scheme × Bytes × Bytes}
    (member : part ∈
      slices [Composite.mldsa algorithm, Composite.trad algorithm, Sig.slhDsa p slhCtx] pk
        signature) :
    part.1.verify part.2.1 (Composite.representative algorithm M ctx) part.2.2 = true :=
  Composite.further_of_VerifyFixed accepted member

/-- Both the public key and signature have the lengths required by the ML-DSA parameters. -/
theorem MlDsa.size_of_Verify {p : MlDsa.Params} {pk M σ ctx : Bytes}
    (accepted : MlDsa.Verify p pk M σ ctx = true) :
    pk.size = MlDsa.publicKeyLength p ∧ σ.size = MlDsa.signatureLength p := by
  unfold MlDsa.Verify at accepted
  split at accepted
  · contradiction
  · simp only [MlDsa.Verify_internal, Bool.and_eq_true, beq_iff_eq] at accepted
    split at accepted
    · assumption
    · contradiction

/-- The SLH-DSA key and signature lengths are checked before the hash tree is verified. -/
theorem SlhDsa.size_of_slh_verify {p : SlhDsa.Params} {pk M σ ctx : Bytes}
    (accepted : SlhDsa.slh_verify p M σ ctx pk = true) :
    pk.size = SlhDsa.publicKeyLength p ∧ σ.size = SlhDsa.signatureLength p := by
  unfold SlhDsa.slh_verify at accepted
  split at accepted
  · contradiction
  · simp only [SlhDsa.slh_verify_internal, beq_iff_eq, bne_iff_ne] at accepted
    split at accepted
    · next key =>
        split at accepted
        · contradiction
        · next sig => exact ⟨key, Decidable.of_not_not sig⟩
    · contradiction

/-- Ed25519 accepts only a 32-byte public key and a 64-byte signature. -/
theorem Ed25519.size_of_verify {pk M σ : Bytes}
    (accepted : Ed25519.verify pk M σ = true) : pk.size = 32 ∧ σ.size = 64 := by
  simp only [Ed25519.verify, Bool.and_eq_true, beq_iff_eq] at accepted
  split at accepted
  · assumption
  · contradiction

/-- Fixed-width ECDSA requires both the uncompressed key and the complete pair of scalars. -/
theorem Ecdsa.size_of_verifyFixed {c : Ecdsa.Curve} {hash : Bytes → Bytes}
    {pk M σ : Bytes} (accepted : Ecdsa.verifyBytes c hash c.decodeFixed pk M σ = true) :
    pk.size = c.publicKeyLength ∧ σ.size = c.fixedLength := by
  obtain ⟨_, _, _, point, pair, _⟩ := Ecdsa.verify_of_verifyBytes accepted
  exact ⟨Ecdsa.size_of_decodePoint point, Ecdsa.size_of_decodeFixed pair⟩

/-- Every fixed-width type enforces the sizes declared by its scheme. A caller-supplied
    `Scheme` alone would carry no such guarantee. -/
theorem size_of_verify {type : SigType} {ctx : Bytes} {scheme : Scheme}
    (made : type.scheme ctx = some scheme) {pk M σ : Bytes}
    (accepted : verify type pk M σ ctx = true) :
    pk.size = scheme.keySize ∧ σ.size = scheme.signatureSize := by
  cases type <;> simp only [SigType.scheme] at made <;>
    simp only [verify, Bool.and_eq_true, Composite.VerifyFixed] at accepted
  case mlDsa => cases made; exact MlDsa.size_of_Verify accepted
  case slhDsa => cases made; exact SlhDsa.size_of_slh_verify accepted
  case ecdsa =>
    split at made
    · cases made
      exact Ecdsa.size_of_verifyFixed accepted.2
    · cases made
  case ed25519 =>
    split at made
    · cases made
      exact Ed25519.size_of_verify accepted.2
    · cases made
  case composite =>
    cases made
    exact size_of_all accepted.2
  case compositeSlhDsa =>
    cases made
    exact size_of_all accepted.2
  all_goals cases made

/-- A truncated or extended key or signature always fails at the public entry point. -/
theorem verify_eq_false_of_wrong_size {type : SigType} {ctx : Bytes} {scheme : Scheme}
    (made : type.scheme ctx = some scheme) {pk M σ : Bytes}
    (wrong : pk.size ≠ scheme.keySize ∨ σ.size ≠ scheme.signatureSize) :
    verify type pk M σ ctx = false := by
  apply Bool.eq_false_iff.mpr
  intro accepted
  have sizes := size_of_verify made accepted
  exact wrong.elim (· sizes.1) (· sizes.2)

/-- DER signatures vary in length. The key still has a fixed size, and the entire
    signature must decode as a pair. -/
theorem size_of_ecdsaDer {algorithm : Ecdsa.Algorithm} {pk M σ ctx : Bytes}
    (accepted : verify (.ecdsaDer algorithm) pk M σ ctx = true) :
    pk.size = algorithm.curve.publicKeyLength ∧
    ∃ r s, Ecdsa.decodeDer σ = some (r, s) := by
  simp only [verify, Bool.and_eq_true] at accepted
  obtain ⟨_, r, s, point, pair, _⟩ := Ecdsa.verify_of_verifyBytes accepted.2
  exact ⟨Ecdsa.size_of_decodePoint point, r, s, pair⟩

/-- The RFC composite requires the complete public key, a full ML-DSA signature prefix
    and a remaining suffix that the DER decoder accepts. -/
theorem size_of_compositeDer {algorithm : Composite.Algorithm} {pk M σ ctx : Bytes}
    (accepted : verify (.compositeDer algorithm) pk M σ ctx = true) :
    pk.size = MlDsa.publicKeyLength algorithm.MLDSA + algorithm.Trad.curve.publicKeyLength ∧
    MlDsa.signatureLength algorithm.MLDSA ≤ σ.size ∧
    ∃ r s, Ecdsa.decodeDer (σ.extract (MlDsa.signatureLength algorithm.MLDSA) σ.size) =
      some (r, s) := by
  obtain ⟨prefixKey, prefixSig⟩ := MlDsa.size_of_Verify (Composite.mldsa_of_Verify accepted)
  obtain ⟨_, r, s, point, decoded, _⟩ := Composite.ecdsa_of_Verify accepted
  have suffixKey := Ecdsa.size_of_decodePoint point
  simp only [Composite.DeserializePublicKey, ByteArray.size_extract] at prefixKey prefixSig suffixKey
  exact ⟨by omega, by omega, r, s, decoded⟩

-- The sizes of the two types of the record format.
#guard (SigType.composite Composite.MLDSA65_ECDSA_P384_SHA512).scheme .empty |>.any fun scheme =>
  scheme.keySize == 2049 && scheme.signatureSize == 3405
#guard (SigType.compositeSlhDsa Composite.MLDSA65_ECDSA_P384_SHA512 SlhDsa.sha2_192s .empty).scheme
  .empty |>.any fun scheme => scheme.keySize == 2097 && scheme.signatureSize == 19629

end SafeVote.Sig
