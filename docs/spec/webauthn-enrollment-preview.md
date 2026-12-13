# Election-bound ballot RP and prospective key enrollment

The Format 2 test-mode preview checks which ballot relying party the election committed to and whether a candidate replacement key signed the registrar's enrollment challenge. An affirmative result carries no power to issue or replace a credential. Ordinary test elections can admit the new key through a [signed replacement](webauthn-ballot-preview.md#witnessed-admission) when their locked credential list and policy commitment explicitly allow it. [Lean enrollment verifier](../../SafeVote/Format2/WebAuthnEnrollment.lean), [ballot assertion profile](webauthn-ballot-preview.md)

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

## Reserve an unsigned replacement

The offline registrar can ask Lean to prepare the exact amendment for the issuer and reviewer. The preview uses one policy for a device change. Earlier ballots retain their standing. The voter’s new key becomes current only after an authorized amendment is accepted in the election history.

1. The registrar authenticates the voter and registration separately. It pins the election, approved policy, witnessed head, handle, old credential and intended new credential. [issuePlatformPermit](../../remote/organizer/platform-replacement.ts) generates a random 32-byte challenge nonce. The registrar keeps the original permit and checks it against its own clock. Five minutes is the local rehearsal limit. See the WebAuthn procedures for [challenge generation](https://www.w3.org/TR/webauthn-3/#sctn-cryptographic-challenges) and [registration](https://www.w3.org/TR/webauthn-3/#sctn-registering-a-new-credential).
2. Run `safevote prepare-platform-replacement test DEFINITION_PIN ELECTION_CODE`. On standard input send seven fields, each preceded by a four-byte big-endian length. In order they are the SVA1 history, canonical policy, approved policy digest, handle, nonce, candidate credential and enrollment assertion. [Lean](../../SafeVote/Format2/WebAuthnGrant.lean) returns JSON containing the checkpoint size as a number and lowercase hex for `root`, `handle`, `oldId`, `newId`, `nonce` and `statement`. The statement is the version 1 roll amendment signing input with `keep-earlier` and `device-change`. Live mode refuses this command.
3. The registrar matches Lean’s reply to the original permit and asks for approval of those exact bytes. The [private journal](../../remote/organizer/platform-claim.ts) checks the current head and reserves both the nonce and the transition from that account’s current credential in one transaction. It saves the statement and a fingerprint of the request. A retry requires the same input, current head, unexpired permit and renewed approval. A pending signer must wait for the transaction to commit.
4. The issuer and reviewer sign the reserved statement. Before submitting their signed amendment, run `safevote check-reserved-reissue test DEFINITION_PIN ELECTION_CODE` against the original witnessed history, signed body, new credential and saved statement. A matched reply binds both signatures to the bytes the registrar approved. Submit that same body and credential for witnessed recording. [Command framing and signed examples](submission-wire.md#match-a-signed-amendment-to-its-reservation)

The operator authenticates each new head and its extension from the prior history before advancing the journal. Restoring an older copy of the entire journal requires an independent custody checkpoint. The journal enforces local uniqueness. A public reader of a version 1 amendment sees the two signatures over the election, account, old and new keys, effect and reason. Those signatures alone cannot establish nonce consumption.

The [proposal test](../../tests/test_platform_grant.ts) recomputes the checkpoint and signing bytes independently. The [registrar test](../../tests/test_platform_replacement.ts) checks expiry, exact consent and restart. The [journal test](../../tests/test_platform_claim.ts) races competing requests and interrupts a process on either side of commit. Run these with `make engine-test`. The browser suite also checks the proposal with a fresh virtual authenticator.

The rehearsal assumes a trusted registrar, a validated registration and an independently retained permit. The witnessed admission test checks the officials’ signatures against the reservation and follows the replacement key through its first recorded ballot. [Witnessed admission test](../../tests/test_witnessed_platform.ts)
