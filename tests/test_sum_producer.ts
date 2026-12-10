// Independent signed vectors. Send the closed election and guardian responses,
// never a claimed plaintext, a list of chosen ballots or a column product.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { frameElection, tallyFixture } from "./tally-fixture.ts";

const limits = { depth: 16, size: 16 * 1024 * 1024 };
function list(value: Value): readonly Value[] {
  assert(typeof value !== "bigint" && typeof value !== "string" && !(value instanceof Uint8Array));
  return value;
}
function pack(value: Value) {
  const encoded = encode(limits, value);
  assert(encoded.ok);
  return Buffer.from(encoded.bytes);
}
function unpack(bytes: Buffer) {
  const decoded = decode(limits, bytes);
  assert(decoded.ok);
  return list(decoded.value);
}
function vector(name: string) {
  const fields = readFileSync("tests/fixtures/" + name + ".txt", "utf8")
    .trim()
    .split(/\r?\n/);
  return (i: number) => Buffer.from(item(fields, i), "base64");
}
const raw = vector("tally");
function command(op: string, input: Buffer, reason = "", source = raw) {
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    [op, "test", source(1).toString("hex"), source(2).toString("hex")],
    input,
    2 * 1024 * 1024,
  );
  if (child.error) throw child.error;
  const output = child.stdout.toString();
  assert.equal(child.status, reason ? 1 : 0, output.slice(0, 180));
  if (reason) {
    assert.equal(output, "refuse " + reason + "\n");
    return {};
  }
  return fieldsOf(parse(output));
}
function statements(result: Record<string, unknown>) {
  return itemsOf(result["statements"]).map((s) => unpack(Buffer.from(textOf(s), "base64")));
}
const closed = frameElection(raw, {
  canvass: 95,
  checkpoint: 95,
  end: [38, 96],
  bodies: [43, 97],
  counts: [],
});
const empty = frameElection(raw, {
  canvass: 135,
  checkpoint: 135,
  end: [38, 41, 136, 138],
  bodies: [43, 46, 137, 139],
  counts: [],
});
function finish(prefix: Buffer, supplied: Value, reason = "", source = raw) {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(prefix.length);
  return command("finish-sum", Buffer.concat([size, prefix, pack(supplied)]), reason, source);
}
function answers(body: readonly Value[]) {
  return [item(body, 0), list(item(body, 2)).map((group) => item(list(group), 3))];
}
const independent = unpack(raw(104));
const response = answers(independent);
const completed = finish(closed, [response]);
const expected = independent.slice(0, 3);
assert.deepEqual(statements(completed), [[...expected, []]]);
assert.deepEqual(command("rehearse-sum", closed), completed);
assert.equal(completed["counted"], 2);
assert.deepEqual(statements(finish(empty, [["city", []]])), [["city", "sum", [], []]]);
finish(closed, [], "tally.rows");
finish(closed, [response, response], "tally.rows");
finish(closed, [["city", []]], "tally.group");
finish(closed, [answers(unpack(raw(110)))], "proof.share");
finish(empty, [response], "tally.group");
command("prepare-sum", tallyFixture().valid, "tally.suffix");
command("finish-sum", Buffer.from([0, 0, 0, 10, 0]), "invalid-wire");
const wrongNote = frameElection(raw, {
  canvass: 95,
  checkpoint: 102,
  end: [38, 96],
  bodies: [43, 97],
  counts: [],
});
command("prepare-sum", wrongNote, "tally.suffix");

const districts = vector("districts");
const two = frameElection(districts, {
  canvass: 37,
  checkpoint: 37,
  end: [38, 40],
  bodies: [39, 41],
  first: [42],
  second: [43],
  counts: [],
});
const rows = statements(command("rehearse-sum", two, "", districts));
assert.deepEqual(
  rows.map((r) => item(r, 0)),
  ["city", "library"],
);
assert.deepEqual(
  rows.map((r) => list(item(r, 2)).map((g) => item(list(g), 2))),
  [[[1n, 1n]], [[1n, 0n]]],
);
assert.deepEqual(statements(finish(two, rows.map(answers), "", districts)), rows);
finish(two, rows.map(answers).toReversed(), "tally.rows", districts);
console.log(
  "Lean produced signed-vector totals from shares, including zero turnout and two contests, and rejected mismatched evidence.",
);
