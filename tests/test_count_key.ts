// A local rehearsal provisions one record key. Reopen it through each permitted
// role and check its signatures with the independent Lean signature verifier.
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTestCountKey, provisionTestCountKey } from "../remote/format2/test-count-key.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { ask, request, type Signed } from "./sig/harness.ts";

const fields = definitionLines("tests/fixtures/tally.txt");
const election = item(fields, 2);
const scope = election.toString("hex");
const limits = { depth: 16, size: 1 << 20 };
function envelope(role: string, body: Buffer): Buffer {
  const decoded = decode(limits, body);
  assert(decoded.ok && Array.isArray(decoded.value));
  const statement: readonly Value[] = decoded.value;
  const encoded = encode(limits, [election, role, 1n, statement.slice(0, -1)]);
  assert(encoded.ok);
  return Buffer.concat([Buffer.from("sv2/id\0"), encoded.bytes]);
}

const dir = mkdtempSync(join(tmpdir(), "sv-count-key-"));
try {
  const path = join(dir, "count.key");
  const publicKey = provisionTestCountKey(path);
  assert.equal(publicKey.length, 2097);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const original = readFileSync(path);
  assert.throws(() => provisionTestCountKey(path), { code: "EEXIST" });
  assert(original.equals(readFileSync(path)), "duplicate provisioning changed the key");
  const count = openTestCountKey(path);
  const close = openTestCountKey(path, "close-row");
  assert.deepEqual(Buffer.from(count.publicKey), publicKey);
  assert.deepEqual(Buffer.from(close.publicKey), publicKey);
  count.publicKey.fill(0);
  assert.deepEqual(Buffer.from(count.publicKey), publicKey);
  const countMessage = envelope("count-row", item(fields, 104));
  const closeMessage = envelope("close-row", item(fields, 97));
  await assert.rejects(count.sign("close-row", closeMessage, scope), /unexpected-role/);
  await assert.rejects(close.sign("count-row", countMessage, scope), /unexpected-role/);
  await assert.rejects(
    count.sign("count-row", countMessage, item(fields, 1).toString("hex")),
    /Invalid test signing input/,
  );
  const signatures: Signed[] = [];
  for (const [authority, role, message] of [
    [count, "count-row", countMessage],
    [close, "close-row", closeMessage],
  ] as const) {
    signatures.push({
      type: "composite-slh:mldsa65-ecdsa-p384-sha512:slh-dsa-sha2-192s",
      pk: publicKey,
      M: message,
      sig: await authority.sign(role, message, scope),
      ctx: Buffer.from("sv2/mldsa65-p384-slh192s/" + role),
      second: Buffer.from("mldsa65-p384-slh192s"),
    });
  }
  assert.deepEqual(await ask(signatures.map(request)), ["1", "1"]);

  chmodSync(path, 0o640);
  assert.throws(() => openTestCountKey(path), /test-count-key-file/);
  chmodSync(path, 0o600);
  chmodSync(dir, 0o750);
  assert.throws(() => openTestCountKey(path), /test-count-key-directory/);
  const other = join(dir, "other");
  assert.throws(() => provisionTestCountKey(other), /test-count-key-directory/);
  assert(!existsSync(other));
  chmodSync(dir, 0o700);
  symlinkSync(path, other);
  assert.throws(() => openTestCountKey(other));
  unlinkSync(other);
  linkSync(path, other);
  assert.throws(() => openTestCountKey(path), /test-count-key-file/);
  assert.throws(() => openTestCountKey(other), /test-count-key-file/);
  unlinkSync(other);

  // Preserve the component count when testing wrong component algorithms.
  const headerEnd = original.indexOf(10) + 1;
  assert(headerEnd > 0);
  const blocks = original
    .subarray(headerEnd)
    .toString("latin1")
    .match(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----\n/g);
  assert(blocks && blocks.length === 3);
  const [ml, ec, slh] = [item(blocks, 0), item(blocks, 1), item(blocks, 2)];
  const header = original.subarray(0, headerEnd);
  const bundle = (...parts: string[]) => Buffer.concat([header, Buffer.from(parts.join(""))]);
  const nonAscii = Buffer.from(original);
  nonAscii[headerEnd] = nonAscii.readUInt8(headerEnd) | 0x80;
  for (const malformed of [
    Buffer.alloc(0),
    Buffer.alloc(32769),
    original.subarray(1),
    Buffer.concat([original, Buffer.of(10)]),
    bundle(ml, ec),
    bundle(ec, ml, slh),
    bundle(ml, ec, ec),
    bundle(ml, ec, slh, slh),
    nonAscii,
  ]) {
    writeFileSync(other, malformed, { mode: 0o600 });
    assert.throws(() => openTestCountKey(other), "accepted malformed key file");
  }
  // @ts-expect-error -- JavaScript callers can supply a role outside the typed union.
  assert.throws(() => openTestCountKey(path, "lock"));
  assert.deepEqual(Buffer.from(openTestCountKey(path).publicKey), publicKey);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Reopened and verified both record-key roles; duplicate, unsafe and malformed key files refused.",
);
