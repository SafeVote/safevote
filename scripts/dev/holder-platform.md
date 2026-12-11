# Rehearse voter signing with a platform passkey

From the repository root, point `CHROMIUM` at a local Chrome, Chromium or Brave executable and run the rehearsal.

```sh
CHROMIUM=/path/to/chromium make holder-platform-test
```

The test uses a fresh loopback page and Chromium's virtual internal authenticator. It creates a platform passkey for this local session. An independent test registrar must approve the election enrollment before the voter can use that passkey to activate the signing child. The Lean checker verifies the enrollment proof and binds the child's hybrid public key to its voter assignment.

The test asks the child to sign for a different voter, replays an earlier assertion, and supplies a genuine assertion with user verification disabled. Each request fails. A fresh, verified assertion then activates signing for the correct assignment. After saving the resulting packet, the test cancels another platform prompt and checks that the saved bytes survive. It records the original packet, closes the browser and signer, and recovers the exact witnessed receipt through the terminal holder's encrypted retry store and public verifier.

## Using the adapter in a developer host

`openPlatformTestDevice(origin, prompt)` is an opt-in Node API in [holder-platform.ts](holder-platform.ts). A trusted local host supplies an exact localhost origin and two browser callbacks. Route `register(options)` to `navigator.credentials.create` and `unlock(options)` to `navigator.credentials.get`, using the browser’s WebAuthn JSON option parsers. Return the resulting credential’s `toJSON()` response. The host verifies the origin, RP ID, fresh challenge, signature and user verification before calling the child. The prompt receives only WebAuthn options. The election’s enrollment messages and ballot statements stay in the local signing path.

The ordinary voter terminal and its `--keep`, `--resume` and `--recover` modes keep their existing entry points. This demonstration holds the passkey binding and the hybrid signing child in memory. Closing the child discards this rehearsal’s hybrid key. Recovery needs the original private assignment, its independently retained code and the encrypted retry packet. A virtual authenticator exercises the browser protocol and cancellation. A physical device trial is still needed to observe its biometric or PIN prompt, authenticator storage and OS cancellation behavior.
