// Differential check of the bounded native reader and its authenticated inputs.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parse } from "./helpers.ts";
import { readCheckpoint, readNote, treeHash } from "./reference/log.ts";

const executable = ".lake/build/bin/safevote";
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const ref = (entries: Uint8Array[]) => hex(treeHash(entries));
const args = (prior: number, older: string, size: number, current: string) => [
  "check-log-prefix-stream",
  String(prior),
  older,
  String(size),
  current,
];
function frame(bytes: Uint8Array): Buffer {
  const n = Buffer.alloc(2);
  n.writeUInt16BE(bytes.length);
  return Buffer.concat([n, bytes]);
}
function run(argv: string[], input: Buffer, expected: string | object) {
  const proc = spawnSync(executable, argv, { input, encoding: "utf8" });
  assert.equal(proc.error, undefined);
  assert.equal(proc.stderr, "");
  if (typeof expected === "string") {
    assert.equal(proc.status, 1);
    assert.equal(proc.stdout, "refuse " + expected + "\n");
  } else {
    assert.equal(proc.status, 0);
    assert.deepEqual(parse(proc.stdout), expected);
  }
}

const values = Array.from({ length: 17 }, (_, i) => Buffer.alloc(i, i));
for (let size = 0; size <= values.length; size++) {
  const entries = values.slice(0, size);
  const root = ref(entries);
  const wire = Buffer.concat(entries.map(frame));
  for (let priorSize = 0; priorSize <= size; priorSize++) {
    const priorRoot = ref(entries.slice(0, priorSize));
    run(args(priorSize, priorRoot, size, root), wire, { priorSize, priorRoot, size, root });
  }
}
const before = ref(values.slice(0, 5)),
  after = ref(values);
const target = args(5, before, values.length, after);
const good = Buffer.concat(values.map(frame));
run(target, good.subarray(0, -1), "invalid-wire");
run(target, Buffer.concat([good, Buffer.from([0])]), "invalid-wire");
run(target, Buffer.from([0]), "invalid-wire");
run(args(values.length + 1, before, values.length, after), good, "log.consistency");
run(args(values.length, before, values.length, after), good, "close.conflict");
run(args(5, after, values.length, after), good, "log.consistency");
run(args(5, before, values.length, before), good, "log.consistency");
for (const position of [1, 10]) {
  const fork = values.map((entry, i) => frame(i === position ? Buffer.from("fork") : entry));
  run(target, Buffer.concat(fork), "log.consistency");
}
run(["check-log-prefix-stream", "05", before, "17", after], good, "invalid-arguments");

// Check actual entry bytes under the closing authority's and witnesses' roots,
// authenticated by an independent full recount at the original election pins.
const example = "examples/sv2/rehearsal/";
const read = (name: string) => readFileSync(example + name);
const record = read("record.svt");
const tally = spawnSync(
  executable,
  [
    "verify-tally",
    "test",
    read("definition.txt").toString().trim(),
    read("election.txt").toString().trim(),
  ],
  { input: record, encoding: "utf8" },
);
assert.equal(tally.status, 0);
const report = parse(tally.stdout);
assert(
  report &&
    typeof report === "object" &&
    "canvassRoot" in report &&
    typeof report.canvassRoot === "string",
);
const entries = record.readUInt32BE(4);
let offset = 32;
function next() {
  const size = record.readUInt32BE(offset);
  const bytes = record.subarray(offset + 4, offset + 4 + size);
  offset += 4 + size;
  return bytes;
}
const [, note] = Array.from({ length: 5 }, next);
assert(note);
const checkpoint = readCheckpoint(readNote(note).text);
assert.equal(checkpoint.size, entries);
const root = hex(checkpoint.root),
  priorRoot = report.canvassRoot;
run(
  args(entries - 1, priorRoot, entries, root),
  Buffer.concat(Array.from({ length: entries }, () => frame(next()))),
  { priorSize: entries - 1, priorRoot, size: entries, root },
);

// 257 maximum-width entries cross both a tile boundary and 16 MiB. Feed a
// pipe incrementally, including a split within the two-byte length word.
const entry = Buffer.alloc(65535, 43),
  count = 257;
const roots = Array.from({ length: count }, () => entry);
const prior = ref(roots.slice(0, 256)),
  final = ref(roots);
const child = spawn(executable, args(256, prior, count, final), {
  stdio: ["pipe", "pipe", "inherit"],
});
const output: Buffer[] = [];
child.stdout.on("data", (b: Buffer) => output.push(b));
const exit = once(child, "close");
const wire = frame(entry);
function* chunks() {
  for (let i = 0; i < count; i++) {
    yield wire.subarray(0, 1);
    yield wire.subarray(1);
  }
}
await pipeline(Readable.from(chunks()), child.stdin);
assert.equal((await exit)[0], 0);
assert.deepEqual(parse(Buffer.concat(output).toString()), {
  priorSize: 256,
  priorRoot: prior,
  size: count,
  root: final,
});
console.log(
  "Streaming roots matched every small prefix, signed canvass evidence and a 257-entry cross-tile pipe.",
);
