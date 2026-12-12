// The city contest is removed and restored before either close. The original
// and final city definitions agree even though its earlier ballots were voided.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { fieldsOf, item, itemsOf, parse } from "./helpers.ts";
import { mixedAmendedFixture } from "./mixed-amended-fixture.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import { sha256, treeHash } from "./reference/log.ts";

const f = mixedAmendedFixture(true);
const view = f.view.rules;
const limits = { depth: 16, size: 1 << 20 };
function array(v: Value): readonly Value[] {
  assert(typeof v !== "bigint" && typeof v !== "string" && !(v instanceof Uint8Array));
  return v;
}
function unpack(raw: Buffer) {
  const value = decode(limits, raw);
  assert(value.ok);
  return array(value.value);
}
function typed(v: Value): unknown {
  if (typeof v === "bigint") return { uint: String(v) };
  if (typeof v === "string") return v;
  if (v instanceof Uint8Array) return { hex: hex(v) };
  return v.map(typed);
}
function hex(raw: Uint8Array) {
  return Buffer.from(raw).toString("hex");
}

function run(packet: Buffer, pin = f.pin) {
  const r = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["review-canvass-rules", "test", pin, f.election],
    packet,
    1 << 20,
  );
  if (r.error) throw r.error;
  return { status: r.status, out: r.stdout.toString(), err: r.stderr.toString() };
}
const accepted = run(f.canvass);
assert.equal(accepted.status, 0, accepted.out + accepted.err);
const report = fieldsOf(parse(accepted.out));
const rules = itemsOf(report["rules"]);
const summary = (contest: string) => [
  "contest",
  contest,
  "plurality",
  "1",
  "0",
  "0",
  "1",
  "dl",
  "sum",
  [],
  [],
  [],
  ["plurality", []],
  [],
];
// Compare the final signed position order and protect every field in each contest summary.
const cityRule = summary("city"),
  libraryRule = summary("library");
assert.equal(rules.length, 21);
assert.deepEqual(rules.slice(19), [libraryRule, cityRule]);

const locked = unpack(view.locked);
const [city, library] = array(item(locked, 8));
assert(city !== undefined && library !== undefined);
const versionPaths = [
  [3, 0],
  [3, 1, 0],
];
const cityStyle = ["city", ["no", "yes"]];
const styleSlots = [
  [9, 0, 4, 1],
  [9, 1, 4, 1],
];
const pin2 = hex(sha256(item(view.changes, 0)[1])),
  pin3 = hex(sha256(item(view.changes, 1)[1]));
function nextState(previous: string, row: number) {
  const id = item(unpack(item(view.entries, row)), 3);
  assert(id instanceof Uint8Array && id.length === 32);
  const input = encode(limits, [Buffer.from(previous, "hex"), id]);
  assert(input.ok);
  return hex(sha256(Buffer.from("sv2/state\0"), input.bytes));
}
const s1 = nextState(f.election, 8),
  s2 = nextState(s1, 9);
assert.deepEqual(report, {
  lockedVersion: 1,
  oldest: 1,
  version: 3,
  state: 2,
  stateDigest: s2,
  definition: pin3,
  votingClose: 11,
  canvassClose: 12,
  votingUnknown: [],
  canvassUnknown: [],
  size: view.entries.length,
  root: hex(treeHash(view.entries)),
  rules,
  ruleChanges: [
    [19, cityRule, libraryRule],
    [20, libraryRule, cityRule],
  ],
  amendments: [
    {
      stage: "pre-close",
      position: 8,
      state: 1,
      stateDigest: s1,
      version: 2,
      definition: pin2,
      effects: [["city", "void"]],
      options: [],
      changed: [...versionPaths, [8, 0, 0], [8, 0, 2, 0, 1], [8, 1], ...styleSlots],
      values: [
        [{ uint: "1" }, { uint: "2" }],
        [null, { hex: f.pin }],
        ["city", "library"],
        ["Measure", "Library levy"],
        [typed(library), null],
        [cityStyle, null],
        [cityStyle, null],
      ],
    },
    {
      stage: "pre-close",
      position: 9,
      state: 2,
      stateDigest: s2,
      version: 3,
      definition: pin3,
      effects: [],
      options: [],
      changed: [...versionPaths, [8, 1], ...styleSlots],
      values: [
        [{ uint: "2" }, { uint: "3" }],
        [{ hex: f.pin }, { hex: pin2 }],
        [null, typed(city)],
        [null, cityStyle],
        [null, cityStyle],
      ],
    },
  ],
});

const badClose = Buffer.from(f.canvass);
badClose[badClose.length - 1] = badClose.readUInt8(badClose.length - 1) ^ 1;
const wrongPin = Buffer.from(f.pin, "hex");
wrongPin[0] = wrongPin.readUInt8(0) ^ 1;
for (const [result, reason] of [
  [run(f.canvass, hex(wrongPin)), "row.body-digest"],
  [run(badClose), "row.body-digest"],
  [run(Buffer.concat([f.canvass, Buffer.of(0)])), "invalid-wire"],
] as const)
  assert.deepEqual(result, { status: 1, out: "refuse " + reason + "\n", err: "" });
console.log("Verified both signed city amendments, their typed changes, and both close positions.");
