// The tester knows which ordinary election was submitted privately. Each public
// verifier process sees only its own signed checkpoints and the requested receipt.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, hash, randomBytes, sign } from "node:crypto";
import { frame } from "../remote/format2/recording.ts";
import { item } from "./helpers.ts";
import { privacyWorlds } from "./privacy-worlds.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { Q } from "./reference/group.ts";

const driver = ".lake/build/bin/test-private-receipt";

function run(mode: string, input: Buffer, status = 0): Buffer {
  const result = spawnSync(driver, [mode], { input, maxBuffer: 4 << 20 });
  assert.ifError(result.error);
  assert.equal(result.status, status, mode);
  assert.equal(result.stderr.length, 0, mode);
  return result.stdout;
}

// Sample the whole field independently, including zero and repeated values.
function scalar(): Buffer {
  for (;;) {
    const bytes = randomBytes(32);
    if (BigInt("0x" + bytes.toString("hex")) < Q) return bytes;
  }
}

function authority() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ format: "jwk" }).x;
  assert(key);
  return {
    key: Buffer.from(key, "base64url"),
    signature: (message: Buffer) => sign(null, message, privateKey),
  };
}

function equalChunks(bytes: Buffer, count: number, width: number) {
  assert.equal(bytes.length, count * width);
  return Array.from({ length: count }, (_, i) => bytes.subarray(i * width, (i + 1) * width));
}

const worlds = await privacyWorlds();
const definition = Buffer.from(worlds.pins.definition, "hex");
const election = Buffer.from(worlds.pins.election, "hex");
const masks = Array.from({ length: 4 * 13 }, scalar);
const sources = [worlds.targetReturns, worlds.otherReturns, worlds.targetVoid, worlds.otherVoid];
function prepare(records: Buffer[], status = 0) {
  const input = Buffer.concat([
    definition,
    election,
    ...records.map((record) => frame(record)),
    ...masks,
  ]);
  try {
    return run("--prepare", input, status);
  } finally {
    input.fill(0);
  }
}
const prepared = prepare(sources);
// Each void slot requires its own authenticated zero-count record. A valid
// counted source for the same voter and admissions cannot stand in for it.
for (const i of [0, 1]) {
  const wrong = sources.with(i + 2, item(sources, i));
  assert.equal(prepare(wrong, 1).toString("utf8"), "refuse private.disposition\n");
}
for (const mask of masks) mask.fill(0);

function word(n: number) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}
function digest(...fields: Buffer[]) {
  return hash("sha256", Buffer.concat(fields), "buffer");
}
function replaceByte(bytes: Buffer, index: number) {
  const changed = Buffer.from(bytes);
  changed.writeUInt8(changed.readUInt8(index) ^ 1, index);
  return changed;
}

const isValueList = (input: Value | undefined): input is readonly Value[] => Array.isArray(input);
function valueList(value: Value | undefined): readonly Value[] {
  assert(isValueList(value));
  return value;
}

// Read the ordinary ballot headers' public identifiers as forbidden byte
// strings. The ordinary final is private input to the experimental verifier.
function ballotIdentifiers(record: Buffer) {
  assert.equal(record.subarray(0, 4).toString(), "SVT1");
  let at = 32;
  function next() {
    const n = record.readUInt32BE(at);
    at += 4;
    const value = record.subarray(at, at + n);
    assert.equal(value.length, n);
    at += n;
    return value;
  }
  for (let i = 0; i < 5; i++) next(); // Definition, canvass, lock, head, checkpoint
  const identifiers: Buffer[] = [];
  const headers: Buffer[] = [];
  for (let i = 0; i < record.readUInt32BE(4); i++) {
    const entry = next();
    const result = decode({ size: 1 << 20, depth: 16 }, entry);
    assert(result.ok);
    const row = valueList(result.value);
    if (row[0] !== "ballot-header") continue;
    headers.push(entry);
    const projection = valueList(row[5]);
    for (const value of [row[3], projection[0], projection[1]]) {
      assert(value instanceof Uint8Array && value.length === 32);
      identifiers.push(Buffer.from(value));
    }
  }
  assert.equal(headers.length, 3);
  // Skip ceremony and registration attachments. These paired elections have no
  // credential amendments. Hash each complete SVB1 exactly as the private input does.
  assert.equal(record.readUInt32BE(16), 0);
  assert.equal(record.readUInt32BE(20), headers.length);
  const beforeBallots = record.readUInt32BE(8) + 2 * record.readUInt32BE(12);
  for (let i = 0; i < beforeBallots; i++) next();
  for (const entry of headers) {
    const body = next();
    const credential = next();
    const count = record.readUInt32BE(at);
    at += 4;
    const parts = Array.from({ length: count }, () => frame(next()));
    identifiers.push(
      credential,
      digest(
        Buffer.from("SVB1"),
        frame(entry),
        frame(body),
        frame(credential),
        word(count),
        ...parts,
      ),
    );
  }
  return identifiers;
}

const packetWidth = 8 * 512 + 4 + 6 * 32;
const trackerWidth = 32;
const checkpoints = [
  [8, 1024],
  [9, 2048],
  [10, 3072],
  [12, 4100],
  [13, packetWidth],
] as const;
const roles = [authority(), authority()];
const keys = Buffer.concat(roles.map((r) => r.key));
assert.equal(keys.length, 64);
assert(!item(roles, 0).key.equals(item(roles, 1).key));
const messageDomain = Buffer.from("SafeVote/PRIV-01/v1/checkpoint");
const receiptDomain = Buffer.from("SafeVote/PRIV-01/v1/receipt");

function checkpointMessages(packet: Buffer) {
  return checkpoints.flatMap(([size, prefix]) =>
    roles.map((_, role) =>
      digest(
        messageDomain,
        definition,
        election,
        word(size),
        word(role),
        word(1800000000 + size + role),
        packet.subarray(0, prefix),
      ),
    ),
  );
}
function signed(messages: Buffer[]) {
  return Buffer.concat(
    messages.map((message, i) => item(roles, i % roles.length).signature(message)),
  );
}
function publicBytes(packet: Buffer, signatures: Buffer) {
  return Buffer.concat([definition, election, keys, packet, signatures]);
}
function verdict(mode: "--verify" | "--receipt", input: Buffer, message: string) {
  const output = run(mode, input, message.startsWith("refuse") ? 1 : 0);
  assert.equal(output.toString("utf8"), message + "\n", mode);
}

const hidden = [
  ...sources.flatMap(ballotIdentifiers),
  Buffer.from(worlds.targetHandle, "hex"),
  Buffer.from(worlds.otherHandle, "hex"),
  Buffer.from(worlds.receipt.tracker, "hex"),
  Buffer.from(worlds.otherTracker, "hex"),
  ...sources.map((source) => digest(source)),
];
const messageCount = checkpoints.length * roles.length;
const results = equalChunks(prepared, 4, packetWidth + trackerWidth + messageCount * 32).map(
  (block, i) => {
    const packet = block.subarray(0, packetWidth);
    const givenTracker = block.subarray(packetWidth, packetWidth + trackerWidth);
    const expectedTracker = digest(
      receiptDomain,
      definition,
      election,
      word(7),
      packet.subarray(0, 1024),
    );
    assert(givenTracker.equals(expectedTracker));
    assert.equal(packet.readUInt32BE(4096), i < 2 ? 0 : 1);
    const messages = checkpointMessages(packet);
    const exported = block.subarray(packetWidth + trackerWidth);
    assert(exported.equals(Buffer.concat(messages)));
    assert(run("--messages", Buffer.concat([definition, election, packet])).equals(exported));
    const signatures = signed(messages);
    const publicRecord = publicBytes(packet, signatures);
    assert(
      hidden.every((field) => !publicRecord.includes(field) && !givenTracker.equals(field)),
      "ordinary ballot identifier or source digest in public evidence",
    );
    return { packet, givenTracker, signatures, publicRecord, messages };
  },
);

const first = item(results, 0);
const saved = first.givenTracker;
for (const [i, result] of results.entries()) {
  assert(result.packet.subarray(0, 2048).equals(first.packet.subarray(0, 2048)));
  assert(result.givenTracker.equals(saved));
  assert.deepEqual(result.messages.slice(0, 4), first.messages.slice(0, 4));
  assert(result.signatures.subarray(0, 4 * 64).equals(first.signatures.subarray(0, 4 * 64)));
  if (i > 0) {
    for (const [k, prior] of result.messages.slice(4).entries())
      assert(!prior.equals(item(first.messages, k + 4)));
  }
  const expected = i < 2 ? "ok 2 1 1" : "ok 0 0 0";
  verdict("--verify", result.publicRecord, expected);
  verdict("--receipt", Buffer.concat([result.publicRecord, saved]), expected);
  verdict(
    "--receipt",
    Buffer.concat([result.publicRecord, replaceByte(saved, 0)]),
    "refuse private.receipt",
  );
}

verdict("--verify", first.publicRecord.subarray(0, -1), "refuse private.encoding");
verdict("--receipt", first.publicRecord, "refuse private.encoding");
for (let i = 0; i < messageCount; i++) {
  const wrong = replaceByte(first.signatures, 64 * i);
  verdict("--verify", publicBytes(first.packet, wrong), "refuse private.signature");
}
// Both signatures are genuine but belong to different checkpoint roles.
const switched = equalChunks(first.signatures, messageCount, 64);
const early = [item(switched, 1), item(switched, 0), ...switched.slice(2)];
verdict("--verify", publicBytes(first.packet, Buffer.concat(early)), "refuse private.signature");
// Signed checkpoints bind both independent election pins.
for (const offset of [0, 32]) {
  verdict("--verify", replaceByte(first.publicRecord, offset), "refuse private.signature");
}

function resignAndRefuse(packet: Buffer) {
  const changedMessages = run("--messages", Buffer.concat([definition, election, packet]));
  assert(changedMessages.equals(Buffer.concat(checkpointMessages(packet))));
  verdict(
    "--verify",
    publicBytes(packet, signed(equalChunks(changedMessages, messageCount, 32))),
    "refuse private.proof",
  );
}

// Change the public canvass ruling in both directions. Even genuinely re-signed
// checkpoints cannot transfer a proof between a counting and a void canvass.
for (const i of [0, 2]) {
  const switchedCanvass = Buffer.from(item(results, i).packet);
  switchedCanvass.writeUInt32BE(i === 0 ? 1 : 0, 4096);
  resignAndRefuse(switchedCanvass);
}
const changed = Buffer.from(first.packet);
const last = changed.subarray(-32);
const scalarValue = (BigInt("0x" + last.toString("hex")) + 1n) % Q;
Buffer.from(scalarValue.toString(16).padStart(64, "0"), "hex").copy(last);
resignAndRefuse(changed);
console.log(
  "Both replacement histories and both canvasses accepted the same earlier receipt. Altered proof, checkpoint signature and receipt controls passed.",
);
