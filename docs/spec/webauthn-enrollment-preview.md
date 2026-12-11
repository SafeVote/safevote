# Election-bound ballot RP and prospective key enrollment

The Format 2 test-mode preview checks which ballot relying party the election committed to and whether a candidate replacement key signed the registrar's enrollment challenge. An affirmative result carries no power to issue or replace a credential. The normal election-definition reader still excludes `webauthn-es256` from the accepted credential types. [Lean enrollment verifier](../../SafeVote/Format2/WebAuthnEnrollment.lean), [ballot assertion profile](webauthn-ballot-preview.md)

## Approval before lock

1. Encode the policy as canonical Format 2 CBOR `["sv2/ballot-rp", 1, "webauthn-es256", rpId, origin]`. Apply the exact-host rules in the ballot profile, including lowercase ASCII and `origin = "https://" + rpId`. Distribute and approve SHA-256 of the exact policy bytes independently of the enrollment requester. The verifier takes that 32-byte pin explicitly.
2. Before ceremony and lock, include exactly one external ID `["other", "urn:safevote:ballot-rp:v1:sha256:HEX"]` in the definition's **top-level** external IDs. HEX is the 64 lowercase hexadecimal digits of the approved policy pin. The entire ASCII prefix `urn:safevote:ballot-rp` is reserved here, including future versions. The check detects that prefix ignoring case and outer ASCII whitespace, then requires the literal pair above, byte for byte. Missing, duplicate, malformed and wrong-kind references fail. Other external IDs keep their existing meaning.
3. Replay the witnessed admission history under the independent definition and election pins. The ceremony and both lock signers authenticate the locked definition containing the reference. Every post-lock definition in the verified history must retain exactly that reference. An amendment cannot introduce a missing policy or change one and restore it later. The preview returns `enrollment.policy` for a missing or ambiguous reference or disagreement with the independent pin. The registrar must choose the trusted history checkpoint and policy pin independently of the claimant.

## Proof of possession after lock

The registrar independently chooses the intended enrolled handle, proposed credential digest and a fresh, unpredictable 32-byte nonce. The verifier looks up that handle's current credential in the checked account table; it also requires the proposed digest to differ. The browser uses the candidate key for a WebAuthn assertion with this raw 32-byte challenge:

```text
SHA256(ASCII("sv2/webauthn-enrollment") || 00 || canonicalCBOR([
  1, lockedDefinitionPin, electionCode, approvedPolicyPin, checkpointSize,
  checkpointRoot, handle, currentCredentialId, proposedCredentialId, registrarNonce
]))
```

Here `00` is one zero byte. The two integers are unsigned and every other array field is a 32-byte byte string. The verifier checks the supplied credential bytes against the proposed digest and the committed RP, then verifies UP, UV, exact origin and the ES256 signature as in the ballot preview. Ballot trackers and account-login challenges use separate transcripts and purposes. No web URL, HTTP request metadata or login configuration supplies the ballot RP.

The [end-to-end test](../../tests/WebAuthnEnrollment.lean) uses fresh signed locks, witnessed prefixes, signed definition amendments and a browser virtual authenticator. It rejects an independent pin mismatch, duplicate or malformed references, a policy appearing only after lock, a changed reference, an unknown account, a different nonce, the same election at a different witnessed head, changed credential bytes and a corrupted assertion. An unchanged reference survives a signed amendment; an assertion for the other election still fails. Run `lake build SafeVote.Format2.WebAuthnEnrollment` followed by `lake env lean --run tests/WebAuthnEnrollment.lean` with the browser test dependencies and Chromium installed.

The core suite replays the [public enrollment vector](../../tests/fixtures/webauthn-enrollment.txt) under its recorded election pins. `make holder-platform-test` also creates a fresh Chromium virtual authenticator and runs the same Lean checks with newly signed election records.

This check proves possession for the specific verified snapshot and challenge. It does not validate a registration attestation, establish who controls the handle, consume or expire the nonce, or update the roll. Live issuance needs authenticated registration, registrar authorization, a fresh accepted head and durable one-time consumption tied to the exact approved replacement. The running recorder continues to enforce the existing credential policy.
