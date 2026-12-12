import SafeVote.Format2.ElectionLock
import SafeVote.Sig.FixedComposite

/-! Exact message inputs for the five ECDSA instances of Composite ML-DSA in SafeVote.
The wire specification below uses the published prefix octets, labels, and choice of
prehash. SHA-256 and SHA-512 denote the project's existing functions. The dispatch
theorems hold for every possible outcome of the component signature checks.

[RFC 10073 §2.2](https://www.rfc-editor.org/rfc/rfc10073.html#section-2.2)
defines the fields, [§3.3](https://www.rfc-editor.org/rfc/rfc10073.html#section-3.3)
defines verification, and [§6](https://www.rfc-editor.org/rfc/rfc10073.html#section-6)
assigns the labels and prehashes. SafeVote adds a third signature to its record scheme. -/

namespace SafeVote.Sig.Representative

/-- The five RFC 10073 ECDSA instances selected by the signature dispatcher. -/
inductive Instance where
  | m44p256 | m65p256 | m65p384 | m87p384 | m87p521

def Instance.algorithm : Instance → Composite.Algorithm
  | .m44p256 => Composite.MLDSA44_ECDSA_P256_SHA256
  | .m65p256 => Composite.MLDSA65_ECDSA_P256_SHA512
  | .m65p384 => Composite.MLDSA65_ECDSA_P384_SHA512
  | .m87p384 => Composite.MLDSA87_ECDSA_P384_SHA512
  | .m87p521 => Composite.MLDSA87_ECDSA_P521_SHA512

def Instance.label : Instance → String
  | .m44p256 => "COMPSIG-MLDSA44-ECDSA-P256-SHA256"
  | .m65p256 => "COMPSIG-MLDSA65-ECDSA-P256-SHA512"
  | .m65p384 => "COMPSIG-MLDSA65-ECDSA-P384-SHA512"
  | .m87p384 => "COMPSIG-MLDSA87-ECDSA-P384-SHA512"
  | .m87p521 => "COMPSIG-MLDSA87-ECDSA-P521-SHA512"

def Instance.prehash : Instance → Bytes → Bytes
  | .m44p256, m => (Hash.Sha256.sha256 m).bytes
  | .m65p256, m | .m65p384, m | .m87p384, m | .m87p521, m => Sha512.sha512 m

/-- Bytes from §2.2, followed by the label, a one-byte field, the original context,
    and the instance's digest of the original message. -/
def wire (i : Instance) (m ctx : Bytes) (length : UInt8) : Bytes :=
  let magic : Bytes := ⟨#[0x43, 0x6f, 0x6d, 0x70, 0x6f, 0x73, 0x69, 0x74,
    0x65, 0x41, 0x6c, 0x67, 0x6f, 0x72, 0x69, 0x74,
    0x68, 0x6d, 0x53, 0x69, 0x67, 0x6e, 0x61, 0x74,
    0x75, 0x72, 0x65, 0x73, 0x32, 0x30, 0x32, 0x35]⟩
  magic ++ i.label.toUTF8 ++ ⟨#[length]⟩ ++ ctx ++ i.prehash m

/-- §3.3 only defines a usable representative for a context of at most 255 octets. -/
def checked (i : Instance) (m ctx : Bytes) : Option Bytes :=
  if ctx.size < 256 then some (wire i m ctx ctx.size.toUInt8) else none

theorem length_exact {ctx : Bytes} (bounded : ctx.size < 256) :
    ctx.size.toUInt8.toNat = ctx.size := by
  simp [Nat.mod_eq_of_lt bounded]

/-- Rewrites the representative used by the fixed-width and DER dispatch theorems. -/
theorem wire_eq (i : Instance) (m ctx : Bytes) :
    Composite.representative i.algorithm m ctx = wire i m ctx ctx.size.toUInt8 := by
  cases i <;> rfl

/-- Valid lengths are exact; oversized contexts produce no representative, including
    context sizes congruent to a valid length modulo 256. -/
theorem checked_eq (i : Instance) (m ctx repr : Bytes) :
    checked i m ctx = some repr ↔
      ctx.size ≤ 255 ∧ repr = Composite.representative i.algorithm m ctx := by
  by_cases h : ctx.size < 256
  · simp [checked, h, show ctx.size ≤ 255 by omega, wire_eq, eq_comm]
  · simp [checked, h, show ¬ctx.size ≤ 255 by omega]

/-- The record keys and signatures, in order, with the primitive, field widths,
    and primitive-specific contexts used by each of the three checks. -/
def LockParts (key repr sig : Bytes) : Prop :=
  ∃ mk ek sk ms es ss : Bytes,
    key = mk ++ (ek ++ sk) ∧ sig = ms ++ (es ++ ss) ∧
    (mk.size = 1952 ∧ ms.size = 3309 ∧
      MlDsa.Verify MlDsa.mlDsa65 mk repr ms "COMPSIG-MLDSA65-ECDSA-P384-SHA512".toUTF8 = true) ∧
    (ek.size = 97 ∧ es.size = 96 ∧
      Ecdsa.verifyBytes Ecdsa.P384_SHA384.curve Ecdsa.P384_SHA384.Hash
        Ecdsa.P384_SHA384.curve.decodeFixed ek repr es = true) ∧
    (sk.size = 48 ∧ ss.size = 16224 ∧
      SlhDsa.slh_verify SlhDsa.sha2_192s repr ss "mldsa65-p384-slh192s".toUTF8 sk = true)

/-- The actual election-lock dispatcher accepts exactly when all three primitives
    accept the RFC octets, with its signed-row application context in those octets.
    The SLH-DSA component additionally uses SafeVote's separate scheme context. -/
theorem election_lock_iff (key m sig : Bytes) :
    Format2.ElectionLock.signatureOK key m sig = true ↔
      ∃ repr, checked .m65p384 m "sv2/mldsa65-p384-slh192s/lock".toUTF8 = some repr ∧
        LockParts key repr sig := by
  rw [Format2.ElectionLock.signatureOK, verify_compositeSlhDsa_iff]
  change (_ ∧ LockParts key (Composite.representative Instance.m65p384.algorithm m
    "sv2/mldsa65-p384-slh192s/lock".toUTF8) sig) ↔ _
  simp only [checked_eq]
  constructor
  · rintro ⟨h, parts⟩
    exact ⟨_, ⟨h, rfl⟩, parts⟩
  · rintro ⟨_, ⟨h, rfl⟩, parts⟩
    exact ⟨h, parts⟩

end SafeVote.Sig.Representative
