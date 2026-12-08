import Hash.Sha256.Api
import SafeVote.ElectionGuard.Parameters

namespace SafeVote.ElectionGuard

abbrev Digest := Hash.Sha256.Digest 32

def specVersion := "2.1.0"
def maxManifestBytes : Nat := 65536

private def versionKey : Digest :=
  ⟨"v2.1.0".toUTF8 ++ ⟨Array.replicate 26 0⟩, by decide⟩

private def keyBlock (key : Digest) (pad : UInt8) : ByteArray :=
  ⟨(key.bytes.data.map (· ^^^ pad)) ++ Array.replicate 32 pad⟩

/-- ElectionGuard §5 uses HMAC-SHA-256 with a public 32-byte key.
    SHA-256 has 64-byte blocks, so each key here has exactly 32 padding bytes. -/
def electionHash (key : Digest) (message : ByteArray) : Digest :=
  let inner := Hash.Sha256.sha256 (keyBlock key 0x36 ++ message)
  Hash.Sha256.sha256 (keyBlock key 0x5c ++ inner.bytes)

/-- Refinement to RFC 2104's inner and outer hashes, using the bit-level
    SHA-256 specification on lists of bytes. -/
theorem electionHash_spec (key : Digest) (message : ByteArray) :
    let padded := key.toList ++ List.replicate 32 (0 : UInt8)
    let inner := Hash.Sha256.Spec.sha256_bytes (padded.map (· ^^^ 0x36) ++ message.data.toList)
    (electionHash key message).toList =
      Hash.Sha256.Spec.sha256_bytes (padded.map (· ^^^ 0x5c) ++ inner) := by
  dsimp only
  rw [electionHash, Hash.Sha256.sha256_spec, ByteArray.toList_data_append]
  rw [← Hash.Sha256.Digest.toList, Hash.Sha256.sha256_spec, ByteArray.toList_data_append]
  simp [keyBlock, Hash.Sha256.Digest.toList]

def parameterHash (guardians quorum : Nat) : Digest :=
  electionHash versionKey (⟨#[0x00]⟩ ++ standardGroup.p ++ standardGroup.q ++ standardGroup.g ++
    be32 guardians.toUInt32 ++ be32 quorum.toUInt32)

def baseHash (hp : Digest) (manifest : ByteArray) : Digest :=
  electionHash hp (⟨#[0x01]⟩ ++ be32 manifest.size.toUInt32 ++ manifest)

structure Context where
  version : String
  group : Group
  guardians : Nat
  quorum : Nat
  manifest : ByteArray
  claimedParameterHash : ByteArray
  claimedBaseHash : ByteArray

/-- Verification 1 for supplied public bytes. Manifest semantics and authenticity
    require further evidence. The guardian bound follows §5.1.3. -/
def checkContext (c : Context) : Except String Unit :=
  if c.version ≠ specVersion then .error "unsupported-eg-version"
  else if c.group ≠ standardGroup then .error "nonstandard-group"
  else if ¬(0 < c.quorum ∧ c.quorum ≤ c.guardians ∧ c.guardians < 2^31) then .error "invalid-quorum"
  else if c.manifest.size > maxManifestBytes then .error "manifest-limit"
  else
    let hp := parameterHash c.guardians c.quorum
    if c.claimedParameterHash ≠ hp.bytes then .error "parameter-hash-mismatch"
    else if c.claimedBaseHash ≠ (baseHash hp c.manifest).bytes then .error "base-hash-mismatch"
    else .ok ()

theorem checkContext_iff (c : Context) :
    checkContext c = .ok () ↔
      c.version = specVersion ∧ c.group = standardGroup ∧
      (0 < c.quorum ∧ c.quorum ≤ c.guardians ∧ c.guardians < 2^31) ∧
      c.manifest.size ≤ maxManifestBytes ∧
      c.claimedParameterHash = (parameterHash c.guardians c.quorum).bytes ∧
      c.claimedBaseHash = (baseHash (parameterHash c.guardians c.quorum) c.manifest).bytes := by
  unfold checkContext
  repeat' split
  all_goals simp_all <;> grind

end SafeVote.ElectionGuard
