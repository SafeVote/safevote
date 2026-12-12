// Independent public transcript for approving a post-lock device replacement.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item, parse } from "./helpers.ts";
import { decode, encode } from "./reference/cbor.ts";
import { readCheckpoint, readNote, treeHash } from "./reference/log.ts";

const stored = new URL("./fixtures/webauthn-enrollment.txt", import.meta.url);
const sha = (raw: Uint8Array) => hash("sha256", raw, "buffer");
const hex = (raw: Uint8Array) => Buffer.from(raw).toString("hex");

export interface PlatformGrantFixture {
  pin: Buffer;
  code: Buffer;
  history: Buffer;
  policy: Buffer;
  approved: Buffer;
  handle: Buffer;
  nonce: Buffer;
  credential: Buffer;
  assertion: Buffer;
}

function fixture(fields: Buffer[]): PlatformGrantFixture {
  assert.equal(fields.length, 32);
  const credential = item(fields, 8);
  assert.deepEqual(sha(credential), item(fields, 6));
  return {
    pin: item(fields, 0),
    code: item(fields, 1),
    history: item(fields, 2),
    policy: item(fields, 3),
    approved: item(fields, 4),
    handle: item(fields, 5),
    nonce: item(fields, 7),
    credential,
    assertion: item(fields, 9),
  };
}

export function platformGrantFixture(): PlatformGrantFixture {
  return fixture(parseDefinitionLines(readFileSync(stored, "utf8")));
}

function frames(buf: Buffer, start: number) {
  let pos = start;
  return () => {
    const length = buf.readUInt32BE(pos);
    pos += 4;
    assert(pos + length <= buf.length);
    const result = buf.subarray(pos, pos + length);
    pos += length;
    return result;
  };
}
// This fixed election has one original roll member and no replacement or ballot.
export interface ExpectedPlatformGrant {
  handle: string;
  oldId: string;
  newId: string;
  nonce: string;
  root: string;
  size: number;
  statement: string;
}
export function expectedPlatformGrant(v: PlatformGrantFixture): ExpectedPlatformGrant {
  const history = v.history;
  assert.equal(history.toString("ascii", 0, 4), "SVA1");
  assert.deepEqual(
    [4, 8, 12].map((i) => history.readUInt32BE(i)),
    [1, 0, 0],
  );
  const take = frames(history, 16);
  const rules = take(),
    leaf = take(),
    oldId = sha(take());
  const decoded = decode({ depth: 16, size: 4096 }, leaf);
  assert(decoded.ok && Array.isArray(decoded.value));
  const handle: unknown = decoded.value[0];
  const oldCredential: unknown = decoded.value[1];
  assert(handle instanceof Uint8Array && oldCredential instanceof Uint8Array);
  assert.deepEqual(Buffer.from(handle), v.handle);
  assert.deepEqual(Buffer.from(oldCredential), oldId);
  assert.equal(rules.toString("ascii", 0, 4), "SVD1");
  const parents = rules.readUInt32BE(4),
    size = rules.readUInt32BE(8);
  const next = frames(rules, 20);
  assert.deepEqual(sha(next()), v.pin);
  next(); // roll header
  next(); // lock
  const cp = readCheckpoint(readNote(next()).text);
  for (let i = 0; i < parents; i++) next();
  const entries = Array.from({ length: size }, next);
  const root = Buffer.from(treeHash(entries));
  assert.equal(cp.size, size);
  assert.deepEqual(Buffer.from(cp.root), root);
  const newId = sha(v.credential);
  const cbor = encode({ depth: 4, size: 1024 }, [
    v.code,
    "roll-amend",
    1n,
    [v.handle, oldId, newId, "keep-earlier", "device-change"],
  ]);
  assert(cbor.ok);
  const statement = Buffer.concat([Buffer.from("sv2/id\0"), cbor.bytes]);
  return {
    handle: hex(v.handle),
    oldId: hex(oldId),
    newId: hex(newId),
    nonce: hex(v.nonce),
    root: hex(root),
    size,
    statement: hex(statement),
  };
}

const packet = (values: Buffer[]) => Buffer.concat(values.map((b) => frame(b)));

function test(input: string) {
  const fields = parseDefinitionLines(input),
    v = fixture(fields);
  const data = [v.history, v.policy, v.approved, v.handle, v.nonce, v.credential, v.assertion];
  const run = (bytes: Buffer, mode = "test") => {
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["prepare-platform-replacement", mode, hex(v.pin), hex(v.code)],
      bytes,
    );
    assert.ifError(result.error);
    assert.equal(result.stderr.toString(), "");
    return result;
  };
  const refuse = (bytes: Buffer, reason: string, mode = "test") => {
    const result = run(bytes, mode);
    assert.equal(result.status, 1);
    assert.equal(result.stdout.toString(), "refuse " + reason + "\n");
  };
  const valid = packet(data);
  const reply = run(valid);
  assert.equal(reply.status, 0, reply.stdout.toString());
  assert.deepEqual(parse(reply.stdout.toString()), expectedPlatformGrant(v));
  refuse(valid, "invalid-arguments", "live");
  refuse(valid.subarray(0, -1), "invalid-wire");
  refuse(Buffer.concat([valid, Buffer.from([0])]), "invalid-wire");
  refuse(packet(data.with(3, v.handle.subarray(1))), "invalid-wire");
  refuse(packet(data.with(6, Buffer.alloc(4214))), "limits.exceeded");
  refuse(packet(data.with(2, v.pin)), "enrollment.policy");
  refuse(packet(data.with(0, item(fields, 10))), "credential.webauthn");
  refuse(packet(data.with(4, v.pin)), "credential.webauthn");
  const altered = Buffer.from(v.assertion);
  altered[altered.length - 1] = altered.readUInt8(altered.length - 1) ^ 1;
  refuse(packet(data.with(6, altered)), "credential.webauthn");
  console.log(
    "Platform replacement grant matched the signed roll and independent signing transcript; refused malformed, unpinned, stale, altered and live requests.",
  );
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  assert(args.length === 0 || (args.length === 1 && args[0] === "--fresh"));
  test(args.length ? readFileSync(0, "utf8") : readFileSync(stored, "utf8"));
}
