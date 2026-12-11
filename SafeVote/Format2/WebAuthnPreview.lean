import SafeVote.Format2.Credential
import SafeVote.Log.Text

/-! Isolated ballot assertion verifier. The caller supplies the authenticated current
credential ID, bound ballot tracker, and independently approved exact-host HTTPS RP.
The deployed credential reader continues to refuse the platform class. -/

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

private def labelOK (s : String) : Bool :=
  let alnum := fun (c : Char) => c.isLower || c.isDigit
  0 < s.utf8ByteSize && s.utf8ByteSize ≤ 63 && alnum s.front && alnum s.back &&
    s.all (fun c => alnum c || c == '-')

private def rpOK (s : String) : Bool :=
  if s.utf8ByteSize > 253 then false else
    let labels := s.splitOn "."
    labels.length ≥ 2 && labels.all labelOK && labels.getLast!.all Char.isLower

private def challengeText (tracker : Digest) : Bytes :=
  let padded := Log.base64 tracker.val
  ⟨(padded.extract 0 43).data.map (fun b => if b == 43 then 45 else if b == 47 then 95 else b)⟩

/-- W3C WebAuthn §5.8.1.2, no cross-origin use. Bind the four leading fields,
and hash the entire original client data including any additional client fields. -/
private def clientOK (rp : String) (tracker : Digest) (data : Bytes) : Bool :=
  let expected := "{\"type\":\"webauthn.get\",\"challenge\":\"".toUTF8 ++ challengeText tracker ++
    ("\",\"origin\":\"https://" ++ rp ++ "\",\"crossOrigin\":false").toUTF8
  data.extract 0 expected.size == expected &&
    (data[expected.size]? == some 0x2c || data[expected.size]? == some 0x7d)

/-- Standalone developer preview, with a bounded exact-EOF CBOR envelope.
For this device-bound subset the only permitted flag byte is UP+UV. -/
def verify (trustedRp : String) (credentialId tracker : Digest) (credential assertion : Bytes) :
    Check Unit := do
  require (credential.size ≤ 256 && assertion.size ≤ 4213) "limits.exceeded"
  require (sha credential == credentialId.val) "row.body-digest"
  require (rpOK trustedRp) "credential.webauthn"
  let .ok (kind, key, some declaredRp, ()) := credentialCodec.decode ⟨4,256⟩ credential
    | throw "credential.webauthn"
  let .ok (auth, client, der, ()) := assertionCodec.decode ⟨4,4213⟩ assertion
    | throw "credential.webauthn"
  require (kind.val == "webauthn-es256" && declaredRp.val == sha trustedRp.toUTF8 &&
    auth.val.extract 0 32 == declaredRp.val && auth.val[32]? == some 5 &&
    clientOK trustedRp tracker client.val) "credential.webauthn"
  require (Sig.Ecdsa.verifyBytes Sig.Ecdsa.P256 Sig.Ecdsa.sha256 Sig.Ecdsa.decodeDer key.val
    (auth.val ++ sha client.val) der.val) "credential.webauthn"

theorem assertion_canonical {b : Bytes} {a : Assertion}
    (ok : assertionCodec.decode ⟨4,4213⟩ b = .ok a) : b = assertionCodec.encode a :=
  assertionCodec.encode_of_decode ok

end SafeVote.Format2.WebAuthnPreview
