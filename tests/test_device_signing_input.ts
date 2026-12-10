// Public bytes from a signed ballot. The device header constrains who may
// request the representative, but must never become part of that message.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { amendmentPractice, draftFixture } from "./draft-fixture.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { checkSigningInput } from "./signing-input.ts";

const isArray = (value: Value): value is readonly Value[] => Array.isArray(value);
function publicKey(credential: Buffer) {
  const decoded = decode({ depth: 16, size: 1 << 20 }, credential);
  assert(decoded.ok && isArray(decoded.value));
  const key = decoded.value[1];
  assert(key instanceof Uint8Array && key.length === 2049);
  assert.deepEqual(decoded.value, ["voter-hybrid", key, []]);
  return Buffer.from(key);
}

const { handle, credential, code, pin, review } = draftFixture();
const key = publicKey(credential);
const other = amendmentPractice();
const scope = code.toString("hex");
const statement = review.subarray(4 + 32); // Skip SVP1 and the public tracker.
const header = Buffer.concat([handle, key]);
const packet = Buffer.concat([header, statement]);

function run(args: string[], input: Buffer, status: number) {
  const reply = runPublicVerifier(".lake/build/bin/safevote", args, input);
  assert.ifError(reply.error);
  assert.equal(reply.stderr.length, 0);
  assert.equal(reply.status, status, args.join(" "));
  return reply.stdout.toString();
}

checkSigningInput("row", "ballot-header", scope, statement, {
  context: "sv2/mldsa65-p384/ballot-header",
});
const ordinary = run(["signing-input", "test", "row", "ballot-header", scope], statement, 0);
const device = ["device-signing-input", "test", scope];
assert.equal(run(device, packet, 0), ordinary);

const domain = Buffer.from("sv2/id\0");
assert.equal(statement[domain.length], 0x84);
for (const input of [
  Buffer.concat([other.handle, key, statement]),
  Buffer.concat([handle, publicKey(other.credential), statement]),
  Buffer.concat([key, handle, statement]),
  Buffer.concat([handle.subarray(1), key, statement]),
  Buffer.concat([handle, key.subarray(1), statement]),
  statement,
  header,
  packet.subarray(0, -1),
  Buffer.concat([packet, Buffer.of(0)]),
  Buffer.concat([header, domain, Buffer.of(0x98, 4), statement.subarray(domain.length + 1)]),
  Buffer.concat([header, Buffer.alloc((1 << 20) + 1)]),
])
  assert.equal(run(device, input, 1), "refuse signing.input\n");
for (const wrong of [pin.toString("hex"), scope.slice(2), scope.toUpperCase(), "-"])
  assert.equal(run(["device-signing-input", "test", wrong], packet, 1), "refuse signing.input\n");
assert.equal(run(["device-signing-input", "live", scope], packet, 1), "refuse invalid-arguments\n");
console.log(
  "Device signing binds the ballot to its handle, key and election and preserves the row representative.",
);
