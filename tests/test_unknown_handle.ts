// Regenerate this public fixture with --fixed-vectors --wire-history --unknown-handle.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { frameAdmissions } from "./amended-fixture.ts";
import { frameDefinition, parseDefinitionLines } from "./definition-fixture.ts";
import { item, fieldsOf, parse } from "./helpers.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { readCheckpoint, readNote, treeHash } from "./reference/log.ts";
import { cbor, sha } from "./results-export-fixture.ts";
import { ask, request } from "./sig/harness.ts";

function array(bytes: Buffer): readonly Value[] {
  const result = decode({ size: 1 << 20, depth: 16 }, bytes);
  assert(result.ok && Array.isArray(result.value));
  return result.value as readonly Value[];
}
function blob(value: Value): Buffer {
  assert(value instanceof Uint8Array);
  return Buffer.from(value);
}
const args = process.argv.slice(2);
assert(args.length === 0 || args.length === 1, "expected optional unpacked public fixture path");
const source = args[0]
  ? readFileSync(args[0])
  : gunzipSync(readFileSync("tests/fixtures/wire-unknown-handle.txt.gz"), {
      maxOutputLength: 1 << 20,
    });
const f = parseDefinitionLines(source.toString("utf8"));
assert.equal(f.length, 29);
const field = (i: number) => item(f, i);
const pins = ["test", field(0).toString("hex"), field(1).toString("hex")];
function run(command: string, input: Buffer, refusal?: string) {
  const r = runPublicVerifier(".lake/build/bin/safevote", [command, ...pins], input);
  if (r.error) throw r.error;
  assert.equal(r.stderr.length, 0);
  assert.equal(r.status, refusal ? 1 : 0, command + " " + (refusal ?? "accept"));
  if (refusal) {
    assert.equal(r.stdout.toString(), "refuse " + refusal + "\n");
    return undefined;
  }
  return fieldsOf(parse(r.stdout.toString()));
}
const rules = {
  locked: field(2),
  head: field(3),
  lock: field(6),
  entries: f.slice(7, 14),
  ceremony: f.slice(14, 20),
  note: field(20),
  changes: [],
  prior: [],
};
const roll: [Buffer, Buffer][] = [[field(4), field(5)]];
const prefix = frameAdmissions({ rules, leaves: roll, replacements: [], ballots: [] });
const enrolled = blob(item(array(field(4)), 0));
const key = blob(item(array(field(5)), 1));
assert.equal(item(array(rules.head), 0), 1n);
assert.deepEqual(blob(item(array(rules.head), 1)), Buffer.from(treeHash([field(4)])));
const goodHeader = array(field(22));
for (const offset of [21, 25]) {
  const entry = field(offset),
    body = field(offset + 1),
    part = field(offset + 2);
  const header = array(body);
  const tag = item(header, 0);
  assert(Array.isArray(tag) && tag[0] === "public" && tag[1] instanceof Uint8Array);
  const registered = Buffer.from(tag[1]).equals(enrolled);
  assert.equal(registered, offset === 21);
  assert.deepEqual(header.slice(1, 5), goodHeader.slice(1, 5));
  assert.deepEqual(blob(item(header, 1)), sha(field(5)));
  assert.deepEqual(cbor(item(header, 5)), cbor([["city", sha(part)]]));
  const message = Buffer.concat([
    Buffer.from("sv2/id\0"),
    cbor([field(1), "ballot-header", 1n, header.slice(0, -1)]),
  ]);
  const tracker = sha(message);
  assert.deepEqual(blob(item(array(entry), 3)), tracker);
  assert.deepEqual(blob(item(array(entry), 4)), sha(body));
  // Lookup precedes signature verification on a refused candidate.
  assert.deepEqual(
    await ask([
      request({
        type: "composite:mldsa65-ecdsa-p384-sha512",
        pk: key,
        M: message,
        sig: blob(item(header, -1)),
        ctx: Buffer.from("sv2/mldsa65-p384/ballot-header"),
      }),
    ]),
    ["1"],
  );
  const end = { ...rules, entries: [...rules.entries, entry], note: field(offset + 3) };
  const checkpoint = readCheckpoint(readNote(end.note).text);
  assert.equal(checkpoint.size, 8);
  assert.deepEqual(checkpoint.root, treeHash(end.entries));
  // Authenticate the longer witnessed checkpoint even on the refused branch.
  run("verify-definition", frameDefinition(end));
  const refusal = registered ? undefined : "ballot.handle";
  const submission = Buffer.concat([
    frame(prefix),
    Buffer.from("SVB1"),
    frame(entry),
    frame(body),
    frame(field(5)),
    Buffer.of(0, 0, 0, 1),
    frame(part),
  ]);
  const candidate = run("check-submission", submission, refusal);
  const recorded = run(
    "verify-admissions",
    frameAdmissions({
      rules: end,
      leaves: roll,
      replacements: [],
      ballots: [[body, field(5), [part]]],
    }),
    refusal,
  );
  if (registered) {
    assert.equal(candidate?.["tracker"], tracker.toString("hex"));
    assert.deepEqual(recorded?.["ballots"], [
      { position: 7, revision: 1, state: 0, tracker: tracker.toString("hex"), parts: ["city"] },
    ]);
  }
}
console.log(
  "Witnessed single-voter roll accepted the enrolled ballot and refused the signed absent handle at submission and replay.",
);
