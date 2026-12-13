// The external request carries the closed SVT1 and public guardian responses.
// The signed sum rows supply independent expected groups, totals and share proofs.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame, type Pins } from "../remote/format2/recording.ts";
import { closedAmendedFixture } from "./closed-amended-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { openCountPrefix } from "./open-count-prefix.ts";
import { openSumResponse } from "./open-sum-response.ts";
import { decode, type Value } from "./reference/cbor.ts";
import { cbor } from "./results-export-fixture.ts";
import { tallyFixture } from "./tally-fixture.ts";

const manifest = fieldsOf(
  parse(readFileSync("tests/fixtures/wire-open-counts/manifest.json", "utf8")),
);
const cases = itemsOf(manifest["cases"]).map(fieldsOf);
function sample(id: string) {
  const entry = cases.find((row) => row["name"] === id);
  assert(entry, id);
  const bytes = readFileSync(textOf(entry["packet"]));
  assert.equal(hash("sha256", bytes), entry["sha256"], id);
  return {
    pins: { definition: textOf(entry["definitionPin"]), election: textOf(entry["electionCode"]) },
    ...openCountPrefix(bytes),
  };
}

function command(name: string, pins: Pins, packet: Buffer, reason?: string) {
  const r = runPublicVerifier(
    ".lake/build/bin/safevote",
    [name, "test", pins.definition, pins.election],
    packet,
    1 << 20,
  );
  assert.ifError(r.error);
  assert.equal(r.stderr.length, 0, name);
  const text = r.stdout.toString();
  assert.equal(r.status, reason ? 1 : 0, name + " " + text.slice(0, 160));
  if (reason) {
    assert.equal(text, "refuse " + reason + "\n", name);
    return {};
  }
  return fieldsOf(parse(text));
}
function array(value: Value): readonly Value[] {
  assert(typeof value !== "bigint" && typeof value !== "string" && !(value instanceof Uint8Array));
  return value;
}
function read(raw: Uint8Array) {
  const decoded = decode({ depth: 16, size: raw.length }, raw);
  assert(decoded.ok);
  return array(decoded.value);
}
function visibleGroupFields(statement: readonly Value[]) {
  return [
    item(statement, 0),
    item(statement, 1),
    array(item(statement, 2)).map((group) => array(group).slice(0, 3)),
    item(statement, 3),
  ];
}
function finish(closed: Buffer, responses: Buffer) {
  return Buffer.concat([frame(closed), responses]);
}
function signedPrefix(closed: Buffer, sums: { entry: Buffer; body: Buffer }[]) {
  return Buffer.concat([
    frame(closed),
    ...sums.flatMap((row) => [frame(row.entry), frame(row.body)]),
  ]);
}

// Each pinned root is the Merkle hash of the entries preceding the canvass close.
for (const [id, canvassRoot, counted] of [
  ["exchange", "08e5af2fc4431109643485b3a7474a0cf17f69a69fd2bb191dbb374dca5819c1", 2],
  ["district-merged", "362f9f6b585878499c4d407ecd5672ddd358a31fb0a9723835f24b83ba70fb1e", 2],
  ["write-in", "c3ef0106f3f1114435370129cbe58582b4b0d11b1a6e27095277384eac655e3b", 2],
  ["empty-election", "92b45c43a009288cf3b3938145c74dcb41b22274e6bd660e32be2ead4195b3a7", 0],
] as const) {
  const { pins, closed, sums } = sample(id);
  // The producer emits empty fingerprints. The retained signed rows include
  // a SHAKE fingerprint of their particular log position.
  const expected = sums.map((r) => [...read(r.body).slice(0, 3), []]);
  const prepared = command("prepare-open-sum", pins, closed);
  assert.equal(prepared["canvassRoot"], canvassRoot);
  assert.equal(prepared["counted"], counted);
  const requests = itemsOf(prepared["contests"]).map(fieldsOf);
  assert.deepEqual(
    requests.map((r) => r["id"]),
    expected.map((r) => r[0]),
  );
  for (const [i, request] of requests.entries()) {
    const groups = itemsOf(request["groups"]).map(fieldsOf);
    const signed = array(item(item(expected, i), 2)).map(array);
    assert.deepEqual(
      groups.map((g) => g["ballots"]),
      signed.map((g) => Number(item(g, 1))),
    );
    for (const [j, g] of groups.entries()) {
      const columns = itemsOf(g["columns"]).map(itemsOf);
      assert.equal(columns.length, array(item(item(signed, j), 2)).length);
      for (const pair of columns) {
        assert.equal(pair.length, 2);
        for (const point of pair) assert.match(textOf(point), /^[0-9a-f]{1024}$/);
      }
    }
  }
  const signed = command("finish-open-sum", pins, finish(closed, openSumResponse(sums)));
  assert.deepEqual(signed, {
    canvassRoot,
    counted,
    statements: expected.map((s) => cbor(s).toString("base64")),
  });
  assert.deepEqual(command("check-open-sum-prefix", pins, signedPrefix(closed, sums)), {
    statements: Buffer.concat(sums.map((row) => frame(row.statement))).toString("base64"),
  });
  const rehearsal = command("rehearse-open-sum", pins, closed);
  assert.equal(rehearsal["canvassRoot"], canvassRoot);
  assert.equal(rehearsal["counted"], counted);
  // A new guardian proof may use different nonces. Its recovered totals and group assignment must agree.
  const outputs = itemsOf(rehearsal["statements"]).map((s) =>
    read(Buffer.from(textOf(s), "base64")),
  );
  assert.deepEqual(outputs.map(visibleGroupFields), expected.map(visibleGroupFields));
}

const city = sample("exchange");
const other = sample("replacement");
// These signed city shares belong to two separate singleton groups.
// The producer requests one pooled group for both and cannot reuse the shares.
const distinct = sample("district-distinct");
command(
  "check-open-sum-prefix",
  distinct.pins,
  signedPrefix(distinct.closed, distinct.sums.slice(0, 1)),
  "tally.rows",
);
const first = item(distinct.sums, 0);
const second = item(distinct.sums, 1);
command(
  "check-open-sum-prefix",
  distinct.pins,
  signedPrefix(distinct.closed, [first, { entry: second.entry, body: first.body }]),
  "row.body-digest",
);
const request = command("prepare-open-sum", distinct.pins, distinct.closed);
const districtGroups = itemsOf(request["contests"]).map((v) =>
  itemsOf(fieldsOf(v)["groups"]).map((g) => fieldsOf(g)["ballots"]),
);
assert.deepEqual(districtGroups, [[2], [1]]);
command(
  "finish-open-sum",
  distinct.pins,
  finish(distinct.closed, openSumResponse(distinct.sums)),
  "proof.share",
);
const external = openSumResponse(city.sums);
command(
  "finish-open-sum",
  city.pins,
  finish(city.closed, openSumResponse(other.sums)),
  "proof.share",
);
command("finish-open-sum", city.pins, finish(city.closed, cbor([])), "tally.rows");
command("finish-open-sum", city.pins, finish(city.closed, cbor([["city", []]])), "tally.group");
command(
  "finish-open-sum",
  city.pins,
  finish(city.closed, external.subarray(0, -1)),
  "invalid-wire",
);
command(
  "prepare-open-sum",
  { ...city.pins, definition: city.pins.election },
  city.closed,
  "row.body-digest",
);
command(
  "finish-open-sum",
  { ...city.pins, election: city.pins.definition },
  finish(city.closed, external),
  "lock.code",
);
command("prepare-sum", city.pins, city.closed, "class.unsupported");
const sum = tallyFixture();
command(
  "prepare-open-sum",
  { definition: sum.pin, election: sum.election },
  sum.missingCount,
  "class.unsupported",
);
const amended = closedAmendedFixture();
command(
  "prepare-open-sum",
  { definition: amended.pin, election: amended.election },
  amended.valid,
  "invalid-wire",
);

console.log(
  "Open sum requests, externally proven sums and rehearsal totals matched the signed records. Unrelated guardians, wrong pins and incompatible profiles were refused.",
);
