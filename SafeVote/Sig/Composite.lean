import SafeVote.Sig.Scheme
import SafeVote.Sig.MlDsa
import SafeVote.Sig.Ecdsa

/-!
# Composite ML-DSA signature verification

RFC 10073 (November 2026, Composite Module-Lattice-Based Digital Signature Algorithm (ML-DSA)
for Use in X.509 Public Key Infrastructure), Section 3.3, for the five algorithms that pair
ML-DSA with ECDSA over P-256, P-384 or P-521. Functions carry the names of the RFC.

There are two entries, and a signature in the form of one is refused by the other:

* `Verify` takes the bytes of the RFC, where the ECDSA signature is a DER `Ecdsa-Sig-Value`.
* `VerifyFixed` takes the form a SafeVote record carries, where the ECDSA signature is the
  fixed-width `r ‖ s`, and where further parts may follow that sign the same message
  representative.

Both compute the message representative of the RFC and give it to the same two verifiers,
`MlDsa.Verify` with the label as context and `Ecdsa.Curve.verify`; the statements at the end
say so. Apart from them this is tested code, not a theorem.
-/

namespace SafeVote.Sig.Composite

/-- Section 6: what an algorithm identifier stands for. `Trad` is the traditional signature
    algorithm: `ecdsa-with-SHA256` over secp256r1, `ecdsa-with-SHA384` over secp384r1 or
    `ecdsa-with-SHA512` over secp521r1. -/
structure Algorithm where
  Label : String
  PH : Bytes → Bytes
  MLDSA : MlDsa.Params
  Trad : Ecdsa.Algorithm

/-- Section 6: id-MLDSA44-ECDSA-P256-SHA256, 1.3.6.1.5.5.7.6.40. -/
def MLDSA44_ECDSA_P256_SHA256 : Algorithm :=
  { Label := "COMPSIG-MLDSA44-ECDSA-P256-SHA256", PH := Ecdsa.sha256, MLDSA := MlDsa.mlDsa44,
    Trad := Ecdsa.P256_SHA256 }

/-- Section 6: id-MLDSA65-ECDSA-P256-SHA512, 1.3.6.1.5.5.7.6.45. -/
def MLDSA65_ECDSA_P256_SHA512 : Algorithm :=
  { Label := "COMPSIG-MLDSA65-ECDSA-P256-SHA512", PH := Sha512.sha512, MLDSA := MlDsa.mlDsa65,
    Trad := Ecdsa.P256_SHA256 }

/-- Section 6: id-MLDSA65-ECDSA-P384-SHA512, 1.3.6.1.5.5.7.6.46. -/
def MLDSA65_ECDSA_P384_SHA512 : Algorithm :=
  { Label := "COMPSIG-MLDSA65-ECDSA-P384-SHA512", PH := Sha512.sha512, MLDSA := MlDsa.mlDsa65,
    Trad := Ecdsa.P384_SHA384 }

/-- Section 6: id-MLDSA87-ECDSA-P384-SHA512, 1.3.6.1.5.5.7.6.49. -/
def MLDSA87_ECDSA_P384_SHA512 : Algorithm :=
  { Label := "COMPSIG-MLDSA87-ECDSA-P384-SHA512", PH := Sha512.sha512, MLDSA := MlDsa.mlDsa87,
    Trad := Ecdsa.P384_SHA384 }

/-- Section 6: id-MLDSA87-ECDSA-P521-SHA512, 1.3.6.1.5.5.7.6.54. -/
def MLDSA87_ECDSA_P521_SHA512 : Algorithm :=
  { Label := "COMPSIG-MLDSA87-ECDSA-P521-SHA512", PH := Sha512.sha512, MLDSA := MlDsa.mlDsa87,
    Trad := Ecdsa.P521_SHA512 }

/-- Section 2.2: the bytes of the ASCII string "CompositeAlgorithmSignatures2025". -/
def Prefix : Bytes := "CompositeAlgorithmSignatures2025".toUTF8

-- Section 2.2: "which in hex is".
#guard Prefix.size == 32 &&
  Ecdsa.toInt Prefix == 0x436F6D706F73697465416C676F726974686D5369676E61747572657332303235

/-- Section 4.1: `mldsaPK` is as long as an ML-DSA public key of the algorithm and `tradPK`
    is the rest. -/
def DeserializePublicKey (algorithm : Algorithm) (bytes : Bytes) : Bytes × Bytes :=
  let length := MlDsa.publicKeyLength algorithm.MLDSA
  (bytes.extract 0 length, bytes.extract length bytes.size)

/-- Section 4.3: `mldsaSig` is as long as an ML-DSA signature of the algorithm and `tradSig`
    is the rest. -/
def DeserializeSignatureValue (algorithm : Algorithm) (bytes : Bytes) : Bytes × Bytes :=
  let length := MlDsa.signatureLength algorithm.MLDSA
  (bytes.extract 0 length, bytes.extract length bytes.size)

/-- Section 3.3, step 3: `M' = Prefix ‖ Label ‖ len(ctx) ‖ ctx ‖ PH(M)`, with `len(ctx)` as
    one byte. -/
def representative (algorithm : Algorithm) (M ctx : Bytes) : Bytes :=
  Prefix ++ algorithm.Label.toUTF8 ++ ⟨#[ctx.size.toUInt8]⟩ ++ ctx ++ algorithm.PH M

-- Appendix D: the two examples of `M'` for id-MLDSA65-ECDSA-P256-SHA512, the message
-- 00 01 … 09 without a context and with the context 08 13 06 12 05 16 26 23. The numbers are
-- copied by script from the text of the RFC.
#guard
  let M' := representative MLDSA65_ECDSA_P256_SHA512 ⟨#[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]⟩ .empty
  M'.size == 130 && Ecdsa.toInt M' ==
    0x436f6d706f73697465416c676f726974686d5369676e61747572657332303235434f4d505349472d4d4c44534136352d45434453412d503235362d534841353132000f89ee1fcb7b0a4f7809d1267a029719004c5a5e5ec323a7c3523a20974f9a3f202f56fadba4cd9e8d654ab9f2e96dc5c795ea176fa20ede8d854c342f903533
#guard
  let M' := representative MLDSA65_ECDSA_P256_SHA512 ⟨#[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]⟩
    ⟨#[0x08, 0x13, 0x06, 0x12, 0x05, 0x16, 0x26, 0x23]⟩
  M'.size == 138 && Ecdsa.toInt M' ==
    0x436f6d706f73697465416c676f726974686d5369676e61747572657332303235434f4d505349472d4d4c44534136352d45434453412d503235362d5348413531320808130612051626230f89ee1fcb7b0a4f7809d1267a029719004c5a5e5ec323a7c3523a20974f9a3f202f56fadba4cd9e8d654ab9f2e96dc5c795ea176fa20ede8d854c342f903533

/-- Section 3.3, `Composite-ML-DSA.Verify(pk, M, s, ctx)`: step 1 refuses a context of more
    than 255 bytes, step 2 separates the keys and the signatures, step 3 computes `M'` and
    step 4 checks each component signature. By Section 4, the ECDSA public key is an
    uncompressed point and the ECDSA signature a DER `Ecdsa-Sig-Value`. A component key or
    signature of the wrong length is refused by its component. -/
def Verify (algorithm : Algorithm) (pk M s ctx : Bytes) : Bool :=
  let (mldsaPK, tradPK) := DeserializePublicKey algorithm pk
  let (mldsaSig, tradSig) := DeserializeSignatureValue algorithm s
  let M' := representative algorithm M ctx
  ctx.size ≤ 255 &&
  MlDsa.Verify algorithm.MLDSA mldsaPK M' mldsaSig algorithm.Label.toUTF8 &&
  Ecdsa.verifyBytes algorithm.Trad.curve algorithm.Trad.Hash Ecdsa.decodeDer tradPK M' tradSig

/-- The ML-DSA component as a scheme: step 4 of Section 3.3, `ML-DSA.Verify` with the label
    as context. -/
def mldsa (algorithm : Algorithm) : Scheme where
  name := algorithm.MLDSA.name
  keySize := MlDsa.publicKeyLength algorithm.MLDSA
  signatureSize := MlDsa.signatureLength algorithm.MLDSA
  verify mldsaPK M' mldsaSig :=
    MlDsa.Verify algorithm.MLDSA mldsaPK M' mldsaSig algorithm.Label.toUTF8

/-- The ECDSA component as a scheme, with the signature as fixed-width `r ‖ s`. -/
def trad (algorithm : Algorithm) : Scheme where
  name := algorithm.Trad.name
  keySize := algorithm.Trad.curve.publicKeyLength
  signatureSize := algorithm.Trad.curve.fixedLength
  verify tradPK M' tradSig :=
    Ecdsa.verifyBytes algorithm.Trad.curve algorithm.Trad.Hash algorithm.Trad.curve.decodeFixed
      tradPK M' tradSig

/-- The form a record carries: the key is `mldsaPK ‖ tradPK` as in the RFC, and the signature
    is `mldsaSig ‖ r ‖ s` with `r` and `s` at fixed width. `further` are parts that come after
    these two in the key and in the signature and that verify the same `M'`; with none, this
    is the composite of the RFC in another encoding. Lengths are exact. -/
def VerifyFixed (algorithm : Algorithm) (further : List Scheme) (pk M s ctx : Bytes) : Bool :=
  ctx.size ≤ 255 &&
  (Scheme.all (mldsa algorithm :: trad algorithm :: further)).verify pk
    (representative algorithm M ctx) s

/-- The RFC's form is accepted only if `ML-DSA.Verify` accepts the message representative
    with the label as context. -/
theorem mldsa_of_Verify {algorithm : Algorithm} {pk M s ctx : Bytes}
    (accepted : Verify algorithm pk M s ctx = true) :
    MlDsa.Verify algorithm.MLDSA (pk.extract 0 (MlDsa.publicKeyLength algorithm.MLDSA))
      (representative algorithm M ctx) (s.extract 0 (MlDsa.signatureLength algorithm.MLDSA))
      algorithm.Label.toUTF8 = true := by
  simp only [Verify, DeserializePublicKey, DeserializeSignatureValue, Bool.and_eq_true] at accepted
  exact accepted.1.2

/-- The record's form is accepted only if `ML-DSA.Verify` accepts the same: the same slice of
    the key, the same message representative, the same slice of the signature and the label as
    context. -/
theorem mldsa_of_VerifyFixed {algorithm : Algorithm} {further : List Scheme} {pk M s ctx : Bytes}
    (accepted : VerifyFixed algorithm further pk M s ctx = true) :
    MlDsa.Verify algorithm.MLDSA (pk.extract 0 (MlDsa.publicKeyLength algorithm.MLDSA))
      (representative algorithm M ctx) (s.extract 0 (MlDsa.signatureLength algorithm.MLDSA))
      algorithm.Label.toUTF8 = true := by
  simp only [VerifyFixed, Bool.and_eq_true] at accepted
  exact part_of_all accepted.2 (part := (mldsa algorithm, _, _)) (List.mem_cons_self ..)

/-- The RFC's form is accepted only if the ECDSA key decodes to a point `Q`, the DER
    signature to a pair `(r, s)`, and `Curve.verify` accepts them for the message
    representative. -/
theorem ecdsa_of_Verify {algorithm : Algorithm} {pk M s ctx : Bytes}
    (accepted : Verify algorithm pk M s ctx = true) :
    ∃ Q r s', algorithm.Trad.curve.decodePoint (DeserializePublicKey algorithm pk).2 = some Q ∧
      Ecdsa.decodeDer (DeserializeSignatureValue algorithm s).2 = some (r, s') ∧
      algorithm.Trad.curve.verify algorithm.Trad.Hash Q (representative algorithm M ctx) r s' =
        true := by
  simp only [Verify, Bool.and_eq_true] at accepted
  exact Ecdsa.verify_of_verifyBytes accepted.2

/-- The record's form is accepted only if the ECDSA key decodes to a point `Q`, the
    fixed-width signature to a pair `(r, s)`, and the same `Curve.verify` accepts them for the
    same message representative. -/
theorem ecdsa_of_VerifyFixed {algorithm : Algorithm} {further : List Scheme} {pk M s ctx : Bytes}
    (accepted : VerifyFixed algorithm further pk M s ctx = true) :
    ∃ Q r s',
      algorithm.Trad.curve.decodePoint
        ((pk.extract (MlDsa.publicKeyLength algorithm.MLDSA) pk.size).extract 0
          algorithm.Trad.curve.publicKeyLength) = some Q ∧
      algorithm.Trad.curve.decodeFixed
        ((s.extract (MlDsa.signatureLength algorithm.MLDSA) s.size).extract 0
          algorithm.Trad.curve.fixedLength) = some (r, s') ∧
      algorithm.Trad.curve.verify algorithm.Trad.Hash Q (representative algorithm M ctx) r s' =
        true := by
  simp only [VerifyFixed, Bool.and_eq_true] at accepted
  have member : (trad algorithm,
      (pk.extract (mldsa algorithm).keySize pk.size).extract 0 (trad algorithm).keySize,
      (s.extract (mldsa algorithm).signatureSize s.size).extract 0
        (trad algorithm).signatureSize) ∈
      slices (mldsa algorithm :: trad algorithm :: further) pk s := by
    rw [slices_cons, slices_cons]
    exact List.mem_cons_of_mem _ (List.mem_cons_self ..)
  have part := part_of_all accepted.2 member
  simp only [trad, mldsa] at part
  exact Ecdsa.verify_of_verifyBytes part

/-- The record's form is accepted only if every further part accepts the same message
    representative under its slices. -/
theorem further_of_VerifyFixed {algorithm : Algorithm} {further : List Scheme}
    {pk M s ctx : Bytes} (accepted : VerifyFixed algorithm further pk M s ctx = true)
    {part : Scheme × Bytes × Bytes}
    (member : part ∈ slices (mldsa algorithm :: trad algorithm :: further) pk s) :
    part.1.verify part.2.1 (representative algorithm M ctx) part.2.2 = true := by
  simp only [VerifyFixed, Bool.and_eq_true] at accepted
  exact part_of_all accepted.2 member

/-- Both forms refuse a context of more than 255 bytes. -/
theorem context_of_Verify {algorithm : Algorithm} {pk M s ctx : Bytes}
    (accepted : Verify algorithm pk M s ctx = true) : ctx.size ≤ 255 := by
  simp only [Verify, Bool.and_eq_true, decide_eq_true_eq] at accepted
  exact accepted.1.1

theorem context_of_VerifyFixed {algorithm : Algorithm} {further : List Scheme}
    {pk M s ctx : Bytes} (accepted : VerifyFixed algorithm further pk M s ctx = true) :
    ctx.size ≤ 255 := by
  simp only [VerifyFixed, Bool.and_eq_true, decide_eq_true_eq] at accepted
  exact accepted.1

end SafeVote.Sig.Composite
