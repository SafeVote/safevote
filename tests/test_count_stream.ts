// Drive the native protocol directly. Wait for each flushed response before
// sending the next row, including the final EOF that completes the stream.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { setImmediate } from "node:timers/promises";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { definitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { frameElection } from "./tally-fixture.ts";

const exe = ".lake/build/bin/safevote";
const command = "check-count-stream";
const limit = 16 * 1024 * 1024;
const limits = { size: limit, depth: 16 };
const fields = definitionLines("tests/fixtures/districts.txt");
const raw = (index: number) => item(fields, index);
const pin = raw(1).toString("hex");
const code = raw(2).toString("hex");
const args = ["test", pin, code];
function word(n: number) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}
const frame = (b: Buffer) => Buffer.concat([word(b.length), b]);
const pair = (i: number) => Buffer.concat([frame(raw(i)), frame(raw(i + 1))]);
const closed = frame(
  frameElection(raw, {
    canvass: 37,
    checkpoint: 37,
    end: [38, 40],
    bodies: [39, 41],
    first: [42],
    second: [43],
    counts: [],
  }),
);
const city = pair(44);
const library = pair(46);
function list(bytes: Buffer) {
  const decoded = decode(limits, bytes);
  assert(decoded.ok);
  const v = decoded.value;
  assert(typeof v !== "bigint" && typeof v !== "string" && !(v instanceof Uint8Array));
  return v;
}
function pack(v: Value) {
  const encoded = encode(limits, v);
  assert(encoded.ok);
  return Buffer.from(encoded.bytes);
}
// Keep every signed field, including the actual predecessor fingerprints.
function statement(index: number) {
  return JSON.stringify({ statement: pack(list(raw(index)).slice(0, -1)).toString("base64") });
}
const cityLine = statement(45);
const libraryLine = statement(47);
const ready = "ready\n";
const first = ready + cityLine + "\n";
const complete = first + libraryLine + "\n";

async function interactive() {
  const child = spawn(exe, [command, ...args], { timeout: 60000 });
  const exit = once(child, "close");
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on("data", (bytes: Buffer) => stdout.push(bytes));
  child.stderr.on("data", (bytes: Buffer) => stderr.push(bytes));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function expect(line: string) {
    const result = await lines.next();
    assert(!result.done, "count stream closed early");
    assert.equal(result.value, line);
  }
  async function send(bytes: Buffer) {
    // Split inside the length word and inside the payload. No timer or
    // assumption about how the receiving kernel coalesces writes.
    for (const part of [
      bytes.subarray(0, 1),
      bytes.subarray(1, 3),
      bytes.subarray(3, 11),
      bytes.subarray(11),
    ]) {
      if (!child.stdin.write(part)) await once(child.stdin, "drain");
      await setImmediate();
    }
  }
  try {
    await send(closed);
    await expect("ready");
    for (const [i, line] of [
      [44, cityLine],
      [46, libraryLine],
    ] as const) {
      await send(frame(raw(i)));
      await send(frame(raw(i + 1)));
      await expect(line);
    }
    child.stdin.end();
    await expect("done");
    assert.deepEqual(await exit, [0, null]);
    assert.equal(Buffer.concat(stdout).toString(), complete + "done\n");
    assert.equal(Buffer.concat(stderr).length, 0);
  } finally {
    if (child.exitCode === null) child.kill();
  }
}
await interactive();

function refused(
  input: Buffer,
  reason: string,
  prior = "",
  parameters = args,
  operation = command,
) {
  const proc = runPublicVerifier(exe, [operation, ...parameters], input, limit);
  if (proc.error) throw proc.error;
  assert.equal(proc.status, 1, operation + " " + reason);
  assert.equal(proc.stderr.length, 0);
  assert.equal(proc.stdout.toString(), prior + "refuse " + reason + "\n");
}
function parity(rows: Buffer[], reason: string) {
  const input = Buffer.concat([closed, ...rows]);
  refused(input, reason, "", args, "check-count-prefix");
  refused(input, reason, rows.length === 1 ? ready : first);
}
parity([pair(48)], "tally.rows"); // Independently signed, library first.
parity([city, pair(48)], "log.fingerprint");
parity([city, pair(56)], "tally.rows");
parity([city, city], "row.duplicate");
parity([city, Buffer.concat([frame(raw(46)), frame(raw(45))])], "row.body-digest");

// Damage the last signature byte and repair only the body hash. All
// statements, projections, row IDs and fingerprints still match.
const body = Buffer.from(raw(47));
body.writeUInt8(body.readUInt8(body.length - 1) ^ 1, body.length - 1);
const entry = [...list(raw(46))];
entry[4] = createHash("sha256").update(body).digest();
parity([city, Buffer.concat([frame(pack(entry)), frame(body)])], "row.signature");

for (const invalid of [
  ["live", pin, code],
  ["test", pin],
  [...args, "extra"],
  ["test", pin.slice(2), code],
  ["test", pin, code.toUpperCase()],
])
  refused(Buffer.alloc(0), "invalid-arguments", "", invalid);
refused(closed, "row.body-digest", "", ["test", code, code]);
refused(closed, "lock.code", "", ["test", pin, pin]);
for (const input of [Buffer.alloc(0), word(0), closed.subarray(0, 3), closed.subarray(0, -1)])
  refused(input, "invalid-wire");
refused(word(limit + 1), "limits.exceeded");
refused(closed, "tally.rows", ready);
refused(Buffer.concat([closed, city]), "tally.rows", first);
for (const input of [
  word(0),
  city.subarray(0, 2),
  city.subarray(0, 8),
  frame(raw(44)),
  Buffer.concat([frame(raw(44)), word(0)]),
  city.subarray(0, -1),
])
  refused(Buffer.concat([closed, input]), "invalid-wire", ready);
refused(Buffer.concat([closed, word(65536)]), "limits.exceeded", ready);
// One byte beyond the remaining aggregate budget, even though the
// second body by itself would be below the per-packet limit.
const tooLong = limit - city.length - 8 - raw(46).length + 1;
refused(Buffer.concat([closed, city, frame(raw(46)), word(tooLong)]), "limits.exceeded", first);
refused(Buffer.concat([closed, city, library, Buffer.of(0)]), "invalid-wire", complete);
console.log(
  "Verified interactive count statements, exact EOF and refusal parity with signed prefixes.",
);
