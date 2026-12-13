import SafeVote.Format2.Credential
import SafeVote.Format2.WebAuthnPolicy
import SafeVote.Log.Text
import SafeVote.Profile.Checked

/-! Shared reader for device-bound ES256 credentials and ballot assertions.
    The caller supplies the authenticated credential ID, approved HTTPS relying
    party and, for assertions, the expected 32-byte challenge. -/

namespace SafeVote.Format2.WebAuthnPreview
open Cbor Profile

private abbrev CredentialFields :=
  Token × { b : Bytes // b.size = 65 } × Option Digest × Unit

private def credentialCodec : Codec CredentialFields :=
  .record (.field .token (.field (.bytes 65) (.field (.option (.bytes 32)) .nil)))

abbrev Assertion := { b : Bytes // b.size = 37 } × { b : Bytes // b.size ≤ 4096 } ×
  { b : Bytes // b.size ≤ 72 } × Unit

def assertionCodec : Codec Assertion :=
  .record (.field (.bytes 37) (.field (.bytesUpTo 4096) (.field (.bytesUpTo 72) .nil)))

abbrev validRp := WebAuthnPolicy.validRp

private def challengeText (tracker : Digest) : Bytes :=
  let padded := Log.base64 tracker.val
  ⟨(padded.extract 0 43).data.map (fun b => if b == 43 then 45 else if b == 47 then 95 else b)⟩

/-- W3C WebAuthn §5.8.1.2, no cross-origin use. Bind the four leading fields,
and hash the entire original client data including any additional client fields. -/
def clientOK (rp : String) (tracker : Digest) (data : Bytes) : Bool :=
  let expected := "{\"type\":\"webauthn.get\",\"challenge\":\"".toUTF8 ++ challengeText tracker ++
    ("\",\"origin\":\"https://" ++ rp ++ "\",\"crossOrigin\":false").toUTF8
  data.extract 0 expected.size == expected &&
    (data[expected.size]? == some 0x2c || data[expected.size]? == some 0x7d)

/-- The credential that names one device key and the committed HTTPS RP. -/
def credentialBytes (trustedRp : String) (key : Bytes) : Bytes :=
  Cbor.encode (.array [.text "webauthn-es256", .bytes key, .array [.bytes (sha trustedRp.toUTF8)]])

/-- Return a canonical uncompressed P-256 public key after authenticating the
    original credential bytes and checking their relying-party binding. -/
def readKey (trustedRp : String) (credentialId : Digest) (credential : Bytes) : Check Bytes := do
  require (credential.size ≤ 256) "limits.exceeded"
  require (sha credential == credentialId.val) "row.body-digest"
  require (validRp trustedRp) "credential.webauthn"
  let .ok (kind, key, some declaredRp, ()) := credentialCodec.decode ⟨4,256⟩ credential
    | throw "credential.webauthn"
  require (kind.val == "webauthn-es256" && declaredRp.val == sha trustedRp.toUTF8) "credential.webauthn"
  let some point := Sig.Ecdsa.P256.decodePoint key.val | throw "credential.webauthn"
  require (Sig.Ecdsa.P256.validPublicKey point) "credential.webauthn"
  return key.val

theorem readKey_digest {trustedRp credentialId credential key}
    (ok : readKey trustedRp credentialId credential = .ok key) : sha credential = credentialId.val := by
  unfold readKey at ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, digest, _⟩ := Checked.bind_ok.mp ok
  exact eq_of_beq (Checked.require_ok.mp digest)

theorem readKey_canonical {trustedRp credentialId credential key}
    (ok : readKey trustedRp credentialId credential = .ok key) :
    credential = credentialBytes trustedRp key ∧ ∃ point, Sig.Ecdsa.P256.decodePoint key = some point ∧
      Sig.Ecdsa.P256.validPublicKey point = true := by
  unfold readKey at ok
  iterate 3 obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  split at ok
  next kind rawKey rp decoded =>
    obtain ⟨_, bound, ok⟩ := Checked.bind_ok.mp ok
    have validFields := Checked.require_ok.mp bound
    simp only [Bool.and_eq_true, beq_iff_eq] at validFields
    obtain ⟨name, policy⟩ := validFields
    split at ok
    next point found =>
      obtain ⟨_, valid, returned⟩ := Checked.bind_ok.mp ok
      cases Checked.pure_ok.mp returned
      have canonical := credentialCodec.encode_of_decode decoded
      change credential = Cbor.encode (.array [.text kind.val, .bytes rawKey.val,
        .array [.bytes rp.val]]) at canonical
      rw [name, policy] at canonical
      exact ⟨canonical, point, found, Checked.require_ok.mp valid⟩
    next => cases ok
  next => cases ok

/-- For this device-bound subset the only permitted assertion flag byte is UP+UV. -/
def verify (trustedRp : String) (credentialId tracker : Digest) (credential assertion : Bytes) :
    Check Unit := do
  require (assertion.size ≤ 4213) "limits.exceeded"
  let key ← readKey trustedRp credentialId credential
  let .ok (auth, client, der, ()) := assertionCodec.decode ⟨4,4213⟩ assertion
    | throw "credential.webauthn"
  require (auth.val.extract 0 32 == sha trustedRp.toUTF8 && auth.val[32]? == some 5 &&
    clientOK trustedRp tracker client.val) "credential.webauthn"
  require (Sig.Ecdsa.verifyBytes Sig.Ecdsa.P256 Sig.Ecdsa.sha256 Sig.Ecdsa.decodeDer key
    (auth.val ++ sha client.val) der.val) "credential.webauthn"

/-- A successful assertion verified the exact decoded authenticator data and
    client bytes, under the RP-bound credential and the expected challenge. -/
theorem verify_ok {trustedRp credentialId tracker credential assertion}
    (ok : verify trustedRp credentialId tracker credential assertion = .ok ()) :
    ∃ key auth client der, readKey trustedRp credentialId credential = .ok key ∧
      assertionCodec.decode ⟨4,4213⟩ assertion = .ok (auth, client, der, ()) ∧
      auth.val.extract 0 32 = sha trustedRp.toUTF8 ∧ auth.val[32]? = some 5 ∧
      clientOK trustedRp tracker client.val = true ∧
      Sig.Ecdsa.verifyBytes Sig.Ecdsa.P256 Sig.Ecdsa.sha256 Sig.Ecdsa.decodeDer key
        (auth.val ++ sha client.val) der.val = true := by
  unfold verify at ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨key, bound, ok⟩ := Checked.bind_ok.mp ok
  split at ok
  next auth client der decoded =>
    obtain ⟨_, binding, signature⟩ := Checked.bind_ok.mp ok
    have checks := Checked.require_ok.mp binding
    simp only [Bool.and_eq_true, beq_iff_eq] at checks
    exact ⟨key, auth, client, der, bound, decoded, checks.1.1, checks.1.2, checks.2,
      Checked.require_ok.mp signature⟩
  next => cases ok

theorem verify_digest {trustedRp credentialId tracker credential assertion}
    (ok : verify trustedRp credentialId tracker credential assertion = .ok ()) :
    sha credential = credentialId.val := by
  obtain ⟨_, _, _, _, key, _⟩ := verify_ok ok
  exact readKey_digest key

theorem assertion_canonical {b : Bytes} {a : Assertion}
    (ok : assertionCodec.decode ⟨4,4213⟩ b = .ok a) : b = assertionCodec.encode a :=
  assertionCodec.encode_of_decode ok

/-- Every verified assertion fits the draft transport and has a nonempty
    canonical encoding, including variable-length client data and DER. -/
theorem verify_size {trustedRp credentialId tracker credential assertion}
    (ok : verify trustedRp credentialId tracker credential assertion = .ok ()) :
    assertion.size ≠ 0 ∧ assertion.size ≤ 4213 := by
  constructor
  · obtain ⟨_, _, _, _, _, decoded, _⟩ := verify_ok ok
    rw [assertion_canonical decoded]
    exact Nat.ne_of_gt (size_encode_pos _)
  · unfold verify at ok
    obtain ⟨_, bound, _⟩ := Checked.bind_ok.mp ok
    simpa using Checked.require_ok.mp bound

end SafeVote.Format2.WebAuthnPreview
