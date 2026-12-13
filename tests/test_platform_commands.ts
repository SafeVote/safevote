// The existing public capture contains the authenticator's own client data and
// the exact amendment body signed by two distinct authorities.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import {
  attachPlatformReplacement,
  challengePlatformReplacement,
  frame,
  preparePlatformReplacement,
  type Pins,
} from "../remote/format2/recording.ts";
import { amendedFixture } from "./amended-fixture.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { sha } from "./results-export-fixture.ts";
import { expectedPlatformGrant, platformGrantFixture } from "./test_platform_grant.ts";
import { witnessedPlatformFinal, witnessedPlatformFixture } from "./test_witnessed_platform.ts";

const isArray = (v: Value): v is readonly Value[] => Array.isArray(v);
function array(raw: Buffer): readonly Value[] {
  const decoded = decode({ depth: 16, size: 1 << 20 }, raw);
  assert(decoded.ok && isArray(decoded.value));
  return decoded.value;
}
function bytes(value: Value | undefined): Buffer {
  assert(value instanceof Uint8Array);
  return Buffer.from(value);
}
function changed(raw: Buffer): Buffer {
  const copy = Buffer.from(raw);
  copy.writeUInt8(copy.readUInt8(0) ^ 1);
  return copy;
}
function packet(fields: Buffer[]): Buffer {
  return Buffer.concat(fields.map((field) => frame(field)));
}
function refuses(operation: string, pins: Pins, input: Buffer, reason: string, mode = "test") {
  const result = runPublicVerifier(
    ".lake/build/bin/safevote",
    [operation, mode, pins.definition, pins.election],
    input,
  );
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.stderr.length, 0, result.stderr.toString());
  assert.equal(result.status, 1);
  assert.equal(result.stdout.toString(), "refuse " + reason + "\n", operation);
}

const v = witnessedPlatformFixture();
const pins = { definition: v.pin.toString("hex"), election: v.code.toString("hex") };
const point = bytes(array(v.credential)[1]);
const amending = array(v.amend);
const signatures = item(amending, 5);
assert(isArray(signatures) && signatures.length === 2);
const issuer = bytes(signatures[0]);
const reviewer = bytes(signatures[1]);
assert.notDeepEqual(issuer, reviewer);

const grant = expectedPlatformGrant(v);
const statement = Buffer.from(grant.statement, "hex");
const client = fieldsOf(parse(bytes(array(v.assertion)[1]).toString("utf8")));
const challenge = Buffer.from(textOf(client["challenge"]), "base64url");
const result = await challengePlatformReplacement(pins, v.history, v.handle, v.nonce, point);
assert.deepEqual(result, {
  ...grant,
  approved: v.approved.toString("hex"),
  statement,
  credential: v.credential,
  policy: v.policy,
  challenge,
});
assert.deepEqual(sha(result.policy), v.approved);
const prepared = (nonce: Buffer, credential: Buffer) =>
  preparePlatformReplacement(
    pins,
    packet([v.history, v.policy, v.approved, v.handle, nonce, credential, v.assertion]),
  );
assert.deepEqual(await prepared(v.nonce, result.credential), grant);
const attach = (
  history: Buffer,
  handle: Buffer,
  credential: Buffer,
  reserved: Buffer,
  first: Buffer,
  second: Buffer,
) => attachPlatformReplacement(pins, history, handle, credential, reserved, first, second);
assert.deepEqual(
  await attach(v.history, v.handle, result.credential, statement, issuer, reviewer),
  v.amend,
);

// The nonce binds the possession challenge. It is absent from the public amendment.
const nonce = changed(v.nonce);
const renewed = await challengePlatformReplacement(pins, v.history, v.handle, nonce, point);
assert.notDeepEqual(renewed.challenge, challenge);
assert.deepEqual(renewed, {
  ...result,
  nonce: nonce.toString("hex"),
  challenge: renewed.challenge,
});
await assert.rejects(prepared(nonce, v.credential), { message: "credential.webauthn" });

const otherKey = witnessedPlatformFinal().credential;
const alternate = await challengePlatformReplacement(
  pins,
  v.history,
  v.handle,
  v.nonce,
  bytes(array(otherKey)[1]),
);
assert.deepEqual(alternate.credential, otherKey);
assert.notEqual(alternate.newId, grant.newId);
assert.notDeepEqual(alternate.challenge, challenge);
assert.notDeepEqual(alternate.statement, statement);
await assert.rejects(prepared(v.nonce, otherKey), { message: "credential.webauthn" });
await assert.rejects(attach(v.history, v.handle, otherKey, statement, issuer, reviewer), {
  message: "amend.signature",
});
await assert.rejects(
  attach(v.history, v.handle, v.credential, changed(statement), issuer, reviewer),
  { message: "row.mismatch" },
);
for (const [first, second] of [
  [reviewer, issuer],
  [changed(issuer), reviewer],
  [issuer, changed(reviewer)],
] as const) {
  await assert.rejects(attach(v.history, v.handle, v.credential, statement, first, second), {
    message: "amend.signature",
  });
}

const challengeCommand = "challenge-platform-replacement";
const attachCommand = "attach-platform-replacement";
const challengeFields = [v.history, v.handle, v.nonce, point];
const attachFields = [v.history, v.handle, v.credential, statement, issuer, reviewer];
for (const [operation, fields] of [
  [challengeCommand, challengeFields],
  [attachCommand, attachFields],
] as const) {
  const request = packet(fields);
  refuses(operation, pins, request, "invalid-arguments", "live");
  refuses(operation, pins, Buffer.concat([request, Buffer.from([0])]), "invalid-wire");
  refuses(operation, pins, request.subarray(0, -1), "invalid-wire");
  refuses(operation, pins, packet(fields.with(1, v.handle.subarray(1))), "invalid-wire");
  refuses(operation, { ...pins, election: pins.definition }, request, "lock.code");
  refuses(operation, { ...pins, definition: pins.election }, request, "row.body-digest");
}

refuses(
  challengeCommand,
  pins,
  packet(challengeFields.with(3, Buffer.alloc(66))),
  "limits.exceeded",
);
refuses(
  challengeCommand,
  pins,
  packet(challengeFields.with(3, Buffer.alloc(65))),
  "credential.webauthn",
);
refuses(
  challengeCommand,
  pins,
  packet([v.history, v.nonce, v.handle, point]),
  "enrollment.account",
);
refuses(attachCommand, pins, packet(attachFields.with(4, issuer.subarray(1))), "invalid-wire");
refuses(attachCommand, pins, packet(attachFields.with(5, Buffer.alloc(3406))), "limits.exceeded");
await assert.rejects(challengePlatformReplacement(pins, v.updated, v.handle, v.nonce, point), {
  message: "enrollment.key",
});
await assert.rejects(attach(v.updated, v.handle, v.credential, statement, issuer, reviewer), {
  message: "amend.signature",
});

// The enrollment-only capture commits to the RP without authorizing platform ballots.
const marker = platformGrantFixture();
refuses(
  challengeCommand,
  { definition: marker.pin.toString("hex"), election: marker.code.toString("hex") },
  packet([marker.history, marker.handle, marker.nonce, point]),
  "credential.type",
);

const ordinary = amendedFixture();
const ordinaryPins = { definition: ordinary.pin, election: ordinary.election };
const leaf = item(ordinary.view.leaves, 0)[0];
const handle = bytes(array(leaf)[0]);
const history = item(ordinary.prefixes, 0);
refuses(
  challengeCommand,
  ordinaryPins,
  packet([history, handle, v.nonce, point]),
  "enrollment.policy",
);
refuses(
  attachCommand,
  ordinaryPins,
  packet([history, handle, v.credential, statement, issuer, reviewer]),
  "enrollment.policy",
);

console.log(
  "Verified the witnessed replacement challenge, its possession proof and the exact two-signature amendment body.",
);
