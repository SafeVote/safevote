// Exercise the browser adapter independently of the signed election fixture.
import assert from "node:assert/strict";
import { signVotingPasskey } from "../ui/format2-voter/passkey.ts";
import { encode } from "./reference/cbor.ts";

const id = Uint8Array.of(1, 2, 3);
const tracker = Uint8Array.from({ length: 32 }, (_, n) => n);
const rp = "vote.example.test";
const origin = "https://" + rp;
const environment = { top: {} as object, origin, location: { origin }, isSecureContext: true };
environment.top = environment;
class Assertion {
  authenticatorData = tracker.slice().buffer;
  clientDataJSON = Uint8Array.of(123, 34, 125).buffer;
  signature = Uint8Array.of(48, 7).buffer;
}
class Credential {
  type = "public-key";
  rawId = id.slice().buffer;
  response = new Assertion();
}
const credential = new Credential();
const auth = Uint8Array.from({ length: 37 }, (_, i) => 255 - i);
credential.response.authenticatorData = auth.buffer;
let calls = 0;
let pending = new AbortController();
let cancelDuringPrompt = false;
async function get(options: CredentialRequestOptions) {
  calls++;
  assert.equal(options.signal, pending.signal);
  assert.deepEqual(options.publicKey, {
    rpId: rp,
    challenge: tracker,
    userVerification: "required",
    allowCredentials: [{ type: "public-key", id }],
  });
  if (cancelDuringPrompt) pending.abort();
  return credential;
}
Object.defineProperties(globalThis, {
  window: { value: environment, configurable: true },
  navigator: { value: { credentials: { get } }, configurable: true },
  PublicKeyCredential: { value: Credential, configurable: true },
  AuthenticatorAssertionResponse: { value: Assertion, configurable: true },
});
const sign = () => signVotingPasskey(id, tracker, pending.signal);
for (const size of [23, 24, 255, 256, 4096]) {
  const json = Uint8Array.from({ length: size }, (_, i) => (i + 17) % 256);
  const der = new Uint8Array(72).fill(9);
  credential.response.clientDataJSON = json.buffer;
  credential.response.signature = der.buffer;
  const expected = encode({ depth: 4, size: 4213 }, [auth, json, der]);
  assert(expected.ok);
  assert.deepEqual(await sign(), expected.bytes);
}
assert.equal(calls, 5);
const noPrompt = () => assert.rejects(sign, /invalid-passkey-request/);
environment.top = {};
await noPrompt();
environment.top = environment;
for (const other of ["http://" + rp, origin + ":8443", "https://sub." + rp]) {
  environment.origin = other;
  environment.location.origin = other;
  await noPrompt();
}
environment.location.origin = origin;
environment.origin = "null";
await noPrompt();
environment.origin = origin;
environment.isSecureContext = false;
await noPrompt();
environment.isSecureContext = true;
for (const [rawId, challenge] of [
  [new Uint8Array(), tracker],
  [new Uint8Array(1024), tracker],
  [id, tracker.subarray(1)],
] as const)
  await assert.rejects(
    signVotingPasskey(rawId, challenge, pending.signal),
    /invalid-passkey-request/,
  );
pending.abort();
await assert.rejects(sign, { name: "AbortError" });
assert.equal(calls, 5);
pending = new AbortController();
credential.rawId = Uint8Array.of(1, 2, 4).buffer;
await assert.rejects(sign, /invalid-passkey-assertion/);
credential.rawId = id.slice().buffer;
credential.response.clientDataJSON = new Uint8Array(4097).buffer;
await assert.rejects(sign, /invalid-passkey-assertion/);
cancelDuringPrompt = true;
await assert.rejects(sign, { name: "AbortError" });
console.log(
  "Voting passkey requests stayed on the test origin, selected one credential, and preserved the three signed fields.",
);
